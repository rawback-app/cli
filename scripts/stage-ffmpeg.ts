import {
  appendFile,
  chmod,
  copyFile,
  cp,
  mkdir,
  mkdtemp,
  readdir,
  rename,
  rm,
  stat,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'

/**
 * Stages ffmpeg and ffprobe for every release target.
 *
 * The CLI needs them because the server never opens an uploaded video: the
 * container metadata, the poster frame and the split-out audio track are all
 * produced locally, and an upload without the metadata is rejected.
 *
 * These come from upstream release archives rather than an npm package, for the
 * reason the exiftool staging script does not have to worry about: ffmpeg-static
 * only ever downloads the *host* platform's binary, so it cannot fill a
 * cross-platform release matrix. Each entry below is an LGPL build invoked as a
 * separate process — the same posture that makes shipping exiftool alongside a
 * proprietary binary fine.
 *
 * Linux and Windows come from BtbN's builds because they are served by GitHub's
 * CDN. The personal web hosts that otherwise publish static ffmpeg builds are
 * the slowest thing in the release by an order of magnitude, and one of them
 * silently moved behind an anti-bot interstitial that answers every download
 * with a few kilobytes of HTML under a 200. BtbN's `latest` release only keeps
 * the two newest release branches, so the asset names are read from the
 * `checksums.sha256` it publishes beside them rather than spelled out here, and
 * every archive is checked against the digest that file lists.
 *
 * macOS has no equivalent CDN-hosted build. Both architectures used to come
 * from osxexperts.net, a personal host that went offline in December 2026 and
 * stopped every release with it. The same builds (8.0 for Intel, 7.1.1 for
 * Apple silicon) are inside the macOS archives of our own v1.0.17 release, so
 * they are taken from there, pinned by digest. Deleting that release breaks
 * this script. The binaries in it already carry our signature;
 * sign-video-tools.ts replaces it like any other.
 */
const defaultOutputRoot = join(import.meta.dir, '..', '.release-artifacts', 'ffmpeg')

/**
 * A release series rather than master, so a release never ships whatever
 * happened to be committed upstream that morning. BtbN drops a series once two
 * newer ones exist; from then on the newest release series it still publishes
 * is staged instead, with a warning to move this pin.
 */
export const SERIES = 'n9.1'

const BTBN_LATEST = 'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest'

/** The release whose macOS archives carry the ffmpeg builds every later release reuses. */
const MACOS_RELEASE = 'https://github.com/rawback-app/cli/releases/download/v1.0.17'

type ArchiveKind = 'gz' | 'xz' | 'zip'

export interface Archive {
  url: string
  /** What the archive must hash to, when that is known before downloading it. */
  sha256?: string
}

export interface BtbnBuild {
  platform: 'linux64' | 'linuxarm64' | 'win64'
  extension: 'tar.xz' | 'zip'
}

export interface Target {
  /** GoReleaser's {{ .Os }} value, which names the staging directory. */
  platform: 'darwin' | 'linux' | 'windows'
  arch: 'arm64' | 'x64'
  executables: string[]
  /**
   * Either a BtbN build, named by whichever series the release carries today,
   * or archives at fixed URLs. A list, because a host may publish one binary
   * per archive.
   */
  source: { btbn: BtbnBuild } | { pinned: Archive[] }
}

const TARGETS: Target[] = [
  {
    arch: 'x64',
    executables: ['ffmpeg', 'ffprobe'],
    platform: 'linux',
    source: { btbn: { extension: 'tar.xz', platform: 'linux64' } },
  },
  {
    arch: 'arm64',
    executables: ['ffmpeg', 'ffprobe'],
    platform: 'linux',
    source: { btbn: { extension: 'tar.xz', platform: 'linuxarm64' } },
  },
  {
    arch: 'x64',
    executables: ['ffmpeg', 'ffprobe'],
    platform: 'darwin',
    source: {
      pinned: [
        {
          sha256: '82ccb659e6ead1b6805f35d0f75e97bb57d39ea702c2c95ed60e94faac5788e7',
          url: `${MACOS_RELEASE}/rawback_Darwin_x86_64.tar.gz`,
        },
      ],
    },
  },
  {
    arch: 'arm64',
    executables: ['ffmpeg', 'ffprobe'],
    platform: 'darwin',
    source: {
      pinned: [
        {
          sha256: '9ec2b775fb1bf338bf7c70c7b9e3f69ceff643b93fa14cd4d92d4d70ead14862',
          url: `${MACOS_RELEASE}/rawback_Darwin_arm64.tar.gz`,
        },
      ],
    },
  },
  {
    arch: 'x64',
    executables: ['ffmpeg.exe', 'ffprobe.exe'],
    platform: 'windows',
    source: { btbn: { extension: 'zip', platform: 'win64' } },
  },
]

/**
 * A download is abandoned once it drops under 100KB/s for a minute, rather than
 * after a fixed wall-clock budget: the slow macOS hosts still get through at
 * their usual few MB/s, while a host that accepts the connection and then
 * never answers cannot burn the whole job. `fetch` has no notion of either,
 * which is how a stalled sidecar download once ran for seventeen minutes
 * before the runner killed it — and it streams these bodies to disk far more
 * slowly than curl does, which every runner and Mac already has.
 */
const STALL_BYTES_PER_SECOND = 100_000
const STALL_SECONDS = 60
/**
 * The waits between attempts. The old two and four seconds were shorter than
 * the five the macOS host asks for in Retry-After, so every retry of a 429
 * landed inside the window that had just refused it.
 */
const BACKOFF_SECONDS = [5, 15, 45, 90]
/** A host may ask for longer than the backoff, but not for the whole job. */
const RETRY_AFTER_CAP_SECONDS = 120
/**
 * All the waiting one host may cost, across every archive it serves. Without
 * it four archives on a host that keeps refusing would wait ten minutes
 * between them, and GoReleaser's own timeout would end the hook without saying
 * which host it was.
 */
const HOST_BACKOFF_BUDGET_SECONDS = 240
/** The pause before the next archive is asked of a host that serves several. */
const SAME_HOST_GAP_SECONDS = 2
/** An interstitial or error page is a few kilobytes; every real build is tens of megabytes. */
const MINIMUM_ARCHIVE_BYTES = 1_000_000

const SIGNATURES: Record<ArchiveKind, number[]> = {
  gz: [0x1f, 0x8b],
  xz: [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00],
  zip: [0x50, 0x4b, 0x03, 0x04],
}

export interface FetchResult {
  /** False when the transfer failed, stalled or ended in an HTTP error. */
  ok: boolean
  /** The last HTTP status, or 0 when there was none to read. */
  status: number
  retryAfterSeconds?: number
}

export type Fetch = (url: string, destination: string) => Promise<FetchResult>

export interface StagingDependencies {
  outputRoot?: string
  targets?: Target[]
  series?: string
  /** Where pinned archives are kept between runs; nothing is kept without it. */
  cacheDir?: string
  env?: NodeJS.ProcessEnv
  fetch?: Fetch
  sleep?: (milliseconds: number) => Promise<unknown>
  random?: () => number
  log?: (message: string) => void
  warn?: (message: string) => void
  minimumArchiveBytes?: number
}

interface Staging {
  outputRoot: string
  series: string
  cacheDir: string | undefined
  env: NodeJS.ProcessEnv
  fetch: Fetch
  sleep: (milliseconds: number) => Promise<unknown>
  random: () => number
  log: (message: string) => void
  warn: (message: string) => void
  minimumArchiveBytes: number
  /** Seconds already spent waiting on each host. */
  waited: Map<string, number>
  /** The last queued download of each host that is asked one archive at a time. */
  queues: Map<string, Promise<unknown>>
  btbn: BtbnRelease
}

/** The archive arrived whole and is not what was asked for; asking again cannot help. */
export class ChecksumError extends Error {}

function archiveKind(name: string): ArchiveKind {
  if (name.endsWith('.zip') || name.endsWith('/zip')) {
    return 'zip'
  }
  return name.endsWith('.gz') ? 'gz' : 'xz'
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** `sha256sum` output: a digest, then the file name, one per line. */
export function parseChecksums(text: string): Map<string, string> {
  const checksums = new Map<string, string>()
  for (const line of text.split('\n')) {
    const match = /^([0-9a-f]{64})\s+\*?(\S+)\s*$/i.exec(line)
    if (match?.[1] && match[2]) {
      checksums.set(match[2], match[1].toLowerCase())
    }
  }
  return checksums
}

/** The series repeats without its `n` prefix, which is how the assets are named. */
export function btbnAssetName(series: string, build: BtbnBuild): string {
  return `ffmpeg-${series}-latest-${build.platform}-lgpl-${series.slice(1)}.${build.extension}`
}

function seriesNumbers(series: string): [number, number] {
  const [major = 0, minor = 0] = series.slice(1).split('.').map(Number)
  return [major, minor]
}

/**
 * Picks one series for every build, so a release never mixes two ffmpeg
 * versions across Linux and Windows. Only names of the shape `btbnAssetName`
 * writes are considered, which is what keeps master, the GPL builds and the
 * shared-library builds out however the list changes.
 */
export function resolveBtbnSeries(
  assets: Iterable<string>,
  builds: BtbnBuild[],
  preferred: string,
): string {
  const names = new Set(assets)
  const complete = (series: string) =>
    builds.every((build) => names.has(btbnAssetName(series, build)))
  if (complete(preferred)) {
    return preferred
  }
  const published = new Set<string>()
  for (const name of names) {
    const match = /^ffmpeg-(n\d+\.\d+)-latest-/.exec(name)
    if (match?.[1]) {
      published.add(match[1])
    }
  }
  const newest = [...published].filter(complete).sort((left, right) => {
    const [leftMajor, leftMinor] = seriesNumbers(left)
    const [rightMajor, rightMinor] = seriesNumbers(right)
    return rightMajor - leftMajor || rightMinor - leftMinor
  })[0]
  if (!newest) {
    throw new Error(
      `BtbN's latest release has no LGPL release series for ${builds.map((build) => build.platform).join(', ')}`,
    )
  }
  return newest
}

/** Only the seconds form: an HTTP date would need this machine's clock to agree with the host's. */
export function parseRetryAfter(headers: string): number | undefined {
  const values = [...headers.matchAll(/^retry-after:[ \t]*(\d+)[ \t]*\r?$/gim)]
  const last = values.at(-1)?.[1]
  return last === undefined ? undefined : Number(last)
}

/**
 * How long to wait before asking again, or undefined when asking again cannot
 * help. A 404 is the same answer every time — retrying it is how a renamed
 * upstream asset used to cost three attempts per target — while a 429, a 5xx or
 * a dropped connection is the host's state right now.
 */
export function retryDelaySeconds(
  result: FetchResult,
  attempt: number,
  jitter = 0,
): number | undefined {
  const refused =
    result.status >= 400 && result.status < 500 && result.status !== 408 && result.status !== 429
  const backoff = BACKOFF_SECONDS[attempt - 1]
  if (refused || backoff === undefined) {
    return undefined
  }
  const asked = Math.min(result.retryAfterSeconds ?? 0, RETRY_AFTER_CAP_SECONDS)
  // Up to a fifth longer, so runs that were refused together do not return together.
  return Math.max(backoff, asked) * (1 + jitter / 5)
}

async function curl(url: string, destination: string): Promise<FetchResult> {
  const headers = `${destination}.headers`
  const child = Bun.spawn(
    [
      'curl',
      '--fail',
      '--silent',
      '--show-error',
      '--location',
      '--speed-limit',
      String(STALL_BYTES_PER_SECOND),
      '--speed-time',
      String(STALL_SECONDS),
      '--dump-header',
      headers,
      '--write-out',
      '%{http_code}',
      '--output',
      destination,
      url,
    ],
    { cwd: tmpdir(), stderr: 'inherit', stdout: 'pipe' },
  )
  const [written, exitCode] = await Promise.all([new Response(child.stdout).text(), child.exited])
  const responseHeaders = await Bun.file(headers)
    .text()
    .catch(() => '')
  await rm(headers, { force: true })
  const status = Number.parseInt(written.trim(), 10)
  const retryAfterSeconds = parseRetryAfter(responseHeaders)
  return {
    ok: exitCode === 0,
    status: Number.isNaN(status) ? 0 : status,
    ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
  }
}

async function sha256(path: string): Promise<string> {
  const hasher = new Bun.CryptoHasher('sha256')
  for await (const chunk of Bun.file(path).stream()) {
    hasher.update(chunk)
  }
  return hasher.digest('hex')
}

/**
 * A 200 is not proof the archive arrived. A host that has quietly put its
 * downloads behind an anti-bot interstitial answers every request with HTML,
 * which would otherwise only surface as an unreadable archive — or, worse, as a
 * released binary that cannot spawn ffmpeg. Returns the digest, which is also
 * compared when the archive has one to match.
 */
async function verify(path: string, archive: Archive, staging: Staging): Promise<string> {
  const { url } = archive
  const kind = archiveKind(url)
  const { size } = await stat(path)
  if (size < staging.minimumArchiveBytes) {
    throw new Error(`${url} returned only ${String(size)} bytes, not an archive`)
  }
  const signature = SIGNATURES[kind]
  const head = new Uint8Array(await Bun.file(path).slice(0, signature.length).arrayBuffer())
  if (signature.some((byte, index) => head[index] !== byte)) {
    throw new Error(`${url} did not return a ${kind} archive`)
  }
  const digest = await sha256(path)
  if (archive.sha256 !== undefined && archive.sha256 !== digest) {
    throw new ChecksumError(`${url} has SHA-256 ${digest}, expected ${archive.sha256}`)
  }
  return digest
}

/** Fetches one URL, waiting between attempts for as long as its host's budget allows. */
async function fetchWithRetries(
  url: string,
  destination: string,
  staging: Staging,
  accept: () => Promise<void>,
): Promise<void> {
  const { host } = new URL(url)
  for (let attempt = 1; ; attempt += 1) {
    const result = await staging.fetch(url, destination)
    let failure: string
    let retry = result
    if (result.ok) {
      try {
        await accept()
        return
      } catch (error) {
        if (error instanceof ChecksumError) {
          throw error
        }
        failure = describe(error)
        // The host answered, with something that is not the file.
        retry = { ok: false, status: 0 }
      }
    } else {
      failure = result.status > 0 ? `HTTP ${String(result.status)}` : 'the transfer failed'
    }
    await rm(destination, { force: true })

    const delay = retryDelaySeconds(retry, attempt, staging.random())
    if (delay === undefined) {
      throw new Error(`Failed to download ${url}: ${failure}`)
    }
    const waited = staging.waited.get(host) ?? 0
    if (waited + delay > HOST_BACKOFF_BUDGET_SECONDS) {
      throw new Error(
        `Failed to download ${url}: ${failure}, and ${host} has already been waited on for ${waited.toFixed(0)}s`,
      )
    }
    staging.waited.set(host, waited + delay)
    staging.warn(`  retrying ${url} in ${delay.toFixed(0)}s: ${failure}`)
    await staging.sleep(delay * 1_000)
  }
}

interface Fetched {
  url: string
  path: string
  size: number
  digest: string
  cached: boolean
}

async function download(archive: Archive, destination: string, staging: Staging): Promise<Fetched> {
  let digest = ''
  await fetchWithRetries(archive.url, destination, staging, async () => {
    digest = await verify(destination, archive, staging)
  })
  const { size } = await stat(destination)
  return { cached: false, digest, path: destination, size, url: archive.url }
}

function cacheName(archive: Archive): string {
  return basename(new URL(archive.url).pathname)
}

/**
 * A fixed URL with a digest is the only thing safe to keep between runs: the
 * digest is what says a kept copy is still the archive, and BtbN's `latest`
 * changes under the same name every day.
 */
async function pinned(archive: Archive, destination: string, staging: Staging): Promise<Fetched> {
  const cacheDir = archive.sha256 === undefined ? undefined : staging.cacheDir
  const kept = cacheDir === undefined ? undefined : join(cacheDir, cacheName(archive))
  if (kept !== undefined && (await Bun.file(kept).exists())) {
    try {
      const digest = await verify(kept, archive, staging)
      const { size } = await stat(kept)
      return { cached: true, digest, path: kept, size, url: archive.url }
    } catch (error) {
      staging.warn(`  discarding cached ${cacheName(archive)}: ${describe(error)}`)
      await rm(kept, { force: true })
    }
  }

  // One archive at a time per host: four at once is what the macOS host
  // answers with 429, and it serves each in well under a second anyway.
  const { host } = new URL(archive.url)
  const previous = staging.queues.get(host) ?? Promise.resolve()
  const queued = previous.then(async () => {
    try {
      return await download(archive, destination, staging)
    } finally {
      await staging.sleep(SAME_HOST_GAP_SECONDS * 1_000)
    }
  })
  staging.queues.set(
    host,
    queued.catch(() => undefined),
  )
  const fetched = await queued

  if (cacheDir !== undefined && kept !== undefined) {
    // Written beside its final name and moved, so a run that is cancelled
    // mid-copy cannot leave half an archive for the next one to find.
    await mkdir(cacheDir, { recursive: true })
    await copyFile(destination, `${kept}.partial`)
    await rename(`${kept}.partial`, kept)
  }
  return fetched
}

/**
 * GoReleaser indents and colours a hook's output, so a `::warning::` line
 * would never reach the runner as an annotation. The step summary is a file,
 * which gets through.
 */
async function warnOfFallback(staging: Staging, series: string): Promise<void> {
  const message = `BtbN no longer publishes ffmpeg ${staging.series}; staged ${series} instead. Update SERIES in scripts/stage-ffmpeg.ts.`
  staging.warn(`warning: ${message}`)
  const summary = staging.env.GITHUB_STEP_SUMMARY
  if (summary) {
    await appendFile(summary, `> [!WARNING]\n> ${message}\n`).catch(() => undefined)
  }
}

/**
 * BtbN's `latest` release, as its own checksum list describes it. Read once for
 * all three builds; read again only when an archive does not match, because the
 * release is replaced every day and a download can straddle that.
 */
class BtbnRelease {
  private readonly builds: BtbnBuild[]
  private rereads = 0
  private checksums: Promise<Map<string, string>> | undefined

  constructor(targets: Target[]) {
    this.builds = targets.flatMap((target) => ('btbn' in target.source ? [target.source.btbn] : []))
  }

  private async read(staging: Staging): Promise<Map<string, string>> {
    const url = `${BTBN_LATEST}/checksums.sha256`
    const scratch = await mkdtemp(join(tmpdir(), 'rawback-ffmpeg-checksums-'))
    const path = join(scratch, 'checksums.sha256')
    try {
      let checksums = new Map<string, string>()
      await fetchWithRetries(url, path, staging, async () => {
        checksums = parseChecksums(await Bun.file(path).text())
        if (checksums.size === 0) {
          throw new Error(`${url} did not return a checksum list`)
        }
      })
      const series = resolveBtbnSeries(checksums.keys(), this.builds, staging.series)
      if (series !== staging.series) {
        await warnOfFallback(staging, series)
      }
      return checksums
    } finally {
      await rm(scratch, { force: true, recursive: true })
    }
  }

  async fetch(build: BtbnBuild, destination: string, staging: Staging): Promise<Fetched> {
    for (;;) {
      const rereads = this.rereads
      this.checksums ??= this.read(staging)
      const checksums = await this.checksums
      const series = resolveBtbnSeries(checksums.keys(), this.builds, staging.series)
      const name = btbnAssetName(series, build)
      const digest = checksums.get(name)
      try {
        return await download(
          { url: `${BTBN_LATEST}/${name}`, ...(digest === undefined ? {} : { sha256: digest }) },
          destination,
          staging,
        )
      } catch (error) {
        if (!(error instanceof ChecksumError) || rereads > 0) {
          throw error
        }
        staging.warn(`  rereading BtbN's checksums: ${describe(error)}`)
        // Three builds can find the same stale list; only the first rereads it.
        if (this.rereads === rereads) {
          this.rereads += 1
          this.checksums = undefined
        }
      }
    }
  }
}

async function run(command: string[], cwd: string): Promise<void> {
  const child = Bun.spawn(command, { cwd, stderr: 'inherit', stdout: 'inherit' })
  if ((await child.exited) !== 0) {
    throw new Error(`Command failed: ${command.join(' ')}`)
  }
}

/**
 * The archives disagree on layout — BtbN nests the binaries under `bin/`, our
 * own release under a directory that is itself called `ffmpeg` — so each file is located by name
 * instead of unpacked with a per-host `--strip-components`. Picking the
 * binaries out also leaves behind ffplay, the manpages and the API docs, which
 * together weigh more than everything the release actually ships.
 */
async function collect(from: string, executables: string[], into: string): Promise<void> {
  const entries = await readdir(from, { recursive: true, withFileTypes: true })
  for (const executable of executables) {
    const match = entries.find(
      (entry) =>
        entry.isFile() && entry.name === executable && !entry.parentPath.includes('__MACOSX'),
    )
    if (!match) {
      throw new Error(`${executable} missing after unpacking`)
    }
    const path = join(into, executable)
    await cp(join(match.parentPath, match.name), path)
    // Archive extraction does not always preserve the executable bit, and a
    // sidecar that cannot be spawned fails every video upload.
    await chmod(path, 0o755)
  }
}

interface Step {
  kind: ArchiveKind
  fetch: (destination: string) => Promise<Fetched>
}

function steps(target: Target, staging: Staging): Step[] {
  const { source } = target
  if ('btbn' in source) {
    const { btbn } = source
    return [
      {
        fetch: (destination) => staging.btbn.fetch(btbn, destination, staging),
        kind: archiveKind(`.${btbn.extension}`),
      },
    ]
  }
  return source.pinned.map((archive) => ({
    fetch: (destination) => pinned(archive, destination, staging),
    kind: archiveKind(archive.url),
  }))
}

async function stage(target: Target, staging: Staging): Promise<void> {
  const label = `${target.platform}/${target.arch}`
  // GoReleaser maps one directory per {{ .Os }}. Both architectures of a
  // platform cannot share it, so the arch is a nested level and the archives
  // entry in .goreleaser.yaml selects with {{ .Arch }}.
  const destination = join(staging.outputRoot, target.platform, target.arch)
  await mkdir(destination, { recursive: true })
  const scratch = await mkdtemp(join(tmpdir(), `rawback-ffmpeg-${target.platform}-${target.arch}-`))
  const unpacked = join(scratch, 'unpacked')
  await mkdir(unpacked)

  try {
    for (const step of steps(target, staging)) {
      const startedAt = Date.now()
      const fetched = await step.fetch(join(scratch, `download.${step.kind}`))
      const seconds = (Date.now() - startedAt) / 1_000
      const megabytes = (fetched.size / 1_000_000).toFixed(1)
      // The digest is logged either way: it is what a new pin is copied from.
      staging.log(
        fetched.cached
          ? `${label}: reused the kept copy of ${fetched.url} (${megabytes}MB, sha256 ${fetched.digest})`
          : `${label}: fetched ${fetched.url} (${megabytes}MB in ${seconds.toFixed(1)}s, sha256 ${fetched.digest})`,
      )
      if (step.kind === 'zip') {
        await new Bun.Archive(Bun.file(fetched.path)).extract(unpacked)
      } else {
        await run(['tar', '-xf', fetched.path], unpacked)
      }
      if (!fetched.cached) {
        await rm(fetched.path, { force: true })
      }
    }
    await collect(unpacked, target.executables, destination)
    staging.log(`${label}: staged ${target.executables.join(' and ')}`)
  } finally {
    await rm(scratch, { force: true, recursive: true })
  }
}

/** Drops what an earlier set of URLs left behind, so the kept copies do not grow with every bump. */
async function pruneCache(cacheDir: string, targets: Target[]): Promise<void> {
  const wanted = new Set(
    targets.flatMap((target) =>
      'pinned' in target.source
        ? target.source.pinned.filter((archive) => archive.sha256 !== undefined).map(cacheName)
        : [],
    ),
  )
  const kept = await readdir(cacheDir).catch(() => [])
  for (const name of kept) {
    if (!wanted.has(name)) {
      await rm(join(cacheDir, name), { force: true, recursive: true })
    }
  }
}

export async function stageFfmpeg(dependencies: StagingDependencies = {}): Promise<void> {
  const env = dependencies.env ?? process.env
  const targets = dependencies.targets ?? TARGETS
  const staging: Staging = {
    btbn: new BtbnRelease(targets),
    cacheDir: dependencies.cacheDir ?? (env.RAWBACK_FFMPEG_CACHE_DIR || undefined),
    env,
    fetch: dependencies.fetch ?? curl,
    log: dependencies.log ?? console.log,
    minimumArchiveBytes: dependencies.minimumArchiveBytes ?? MINIMUM_ARCHIVE_BYTES,
    outputRoot: dependencies.outputRoot ?? defaultOutputRoot,
    queues: new Map(),
    random: dependencies.random ?? Math.random,
    series: dependencies.series ?? SERIES,
    sleep: dependencies.sleep ?? Bun.sleep,
    waited: new Map(),
    warn: dependencies.warn ?? console.warn,
  }

  await rm(staging.outputRoot, { force: true, recursive: true })
  if (staging.cacheDir !== undefined) {
    await pruneCache(staging.cacheDir, targets)
  }

  // The targets are started together and settled rather than raced, so a
  // nightly run reports every host that has rotted instead of only the first.
  // Archives that share a host still wait for each other, in `pinned`.
  const results = await Promise.allSettled(targets.map((target) => stage(target, staging)))
  const failures = results.filter((result) => result.status === 'rejected')

  if (failures.length > 0) {
    for (const failure of failures) {
      staging.warn(describe(failure.reason))
    }
    throw new Error(
      `Failed to stage ffmpeg for ${String(failures.length)} of ${String(targets.length)} targets`,
    )
  }
}

if (import.meta.main) {
  await stageFfmpeg()
}
