import { afterEach, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { zipSync } from 'fflate'

import {
  btbnAssetName,
  type Fetch,
  type FetchResult,
  parseChecksums,
  parseRetryAfter,
  resolveBtbnSeries,
  retryDelaySeconds,
  stageFfmpeg,
  type StagingDependencies,
  type Target,
} from '../scripts/stage-ffmpeg.ts'

const BTBN = 'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest'
const CHECKSUMS = `${BTBN}/checksums.sha256`
const MAC = 'https://mac.example'

const windows: Target = {
  arch: 'x64',
  executables: ['ffmpeg.exe', 'ffprobe.exe'],
  platform: 'windows',
  source: { btbn: { extension: 'zip', platform: 'win64' } },
}

const directories: string[] = []

afterEach(async () => {
  await Promise.all(directories.splice(0).map((path) => rm(path, { force: true, recursive: true })))
})

async function temporary(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), 'rawback-stage-ffmpeg-'))
  directories.push(path)
  return path
}

function digestOf(bytes: Uint8Array): string {
  return new Bun.CryptoHasher('sha256').update(bytes).digest('hex')
}

function archiveOf(files: string[], marker = 'fixture'): Uint8Array {
  const entries: Record<string, Uint8Array> = {}
  for (const file of files) {
    entries[file] = new TextEncoder().encode(`${marker} ${file}`)
  }
  return zipSync(entries)
}

function checksumList(entries: Record<string, Uint8Array>): Uint8Array {
  const lines = Object.entries(entries).map(([name, bytes]) => `${digestOf(bytes)}  ${name}`)
  return new TextEncoder().encode(`${lines.join('\n')}\n`)
}

type Answer = Uint8Array | { status: number; retryAfterSeconds?: number }

/**
 * Stands in for curl. Each URL answers from its list in order and repeats the
 * last entry, so one entry is a host that always says the same thing.
 */
function host(answers: Record<string, Answer[]>) {
  const requests: string[] = []
  const inFlight = new Map<string, number>()
  let mostAtOnce = 0
  const fetch: Fetch = async (url, destination) => {
    const asked = requests.filter((request) => request === url).length
    requests.push(url)
    const { host: name } = new URL(url)
    inFlight.set(name, (inFlight.get(name) ?? 0) + 1)
    mostAtOnce = Math.max(mostAtOnce, inFlight.get(name) ?? 0)
    // Long enough for a second request to the same host to overlap this one.
    await Bun.sleep(5)
    inFlight.set(name, (inFlight.get(name) ?? 1) - 1)

    const list = answers[url] ?? []
    const answer = list[Math.min(asked, list.length - 1)]
    if (answer === undefined) {
      return { ok: false, status: 404 }
    }
    if (answer instanceof Uint8Array) {
      await writeFile(destination, answer)
      return { ok: true, status: 200 }
    }
    const result: FetchResult = { ok: false, status: answer.status }
    if (answer.retryAfterSeconds !== undefined) {
      result.retryAfterSeconds = answer.retryAfterSeconds
    }
    return result
  }
  return { fetch, mostAtOnce: () => mostAtOnce, requests }
}

async function staging(overrides: StagingDependencies) {
  const outputRoot = join(await temporary(), 'ffmpeg')
  const logs: string[] = []
  const warnings: string[] = []
  const sleeps: number[] = []
  const dependencies: StagingDependencies = {
    env: {},
    log: (message) => logs.push(message),
    minimumArchiveBytes: 1,
    outputRoot,
    random: () => 0,
    sleep: async (milliseconds) => {
      sleeps.push(milliseconds)
    },
    warn: (message) => warnings.push(message),
    ...overrides,
  }
  return { dependencies, logs, outputRoot, sleeps, warnings }
}

describe('BtbN asset selection', () => {
  const builds = [
    { extension: 'tar.xz', platform: 'linux64' },
    { extension: 'tar.xz', platform: 'linuxarm64' },
    { extension: 'zip', platform: 'win64' },
  ] as const
  const seriesAssets = (series: string) => builds.map((build) => btbnAssetName(series, build))

  test('reads sha256sum output', () => {
    const checksums = parseChecksums(
      [
        `${'a'.repeat(64)}  ffmpeg-n9.1-latest-win64-lgpl-9.1.zip`,
        `${'B'.repeat(64)} *ffmpeg-master-latest-linux64-lgpl.tar.xz`,
        '<html>not a checksum</html>',
        '',
      ].join('\n'),
    )
    expect([...checksums]).toEqual([
      ['ffmpeg-n9.1-latest-win64-lgpl-9.1.zip', 'a'.repeat(64)],
      ['ffmpeg-master-latest-linux64-lgpl.tar.xz', 'b'.repeat(64)],
    ])
  })

  test('names assets the way the release does', () => {
    expect(btbnAssetName('n9.1', { extension: 'tar.xz', platform: 'linuxarm64' })).toBe(
      'ffmpeg-n9.1-latest-linuxarm64-lgpl-9.1.tar.xz',
    )
  })

  test('keeps the pinned series while the release carries it', () => {
    const assets = [...seriesAssets('n8.1'), ...seriesAssets('n9.1'), ...seriesAssets('n10.0')]
    expect(resolveBtbnSeries(assets, [...builds], 'n9.1')).toBe('n9.1')
  })

  test('falls back to the newest release series, compared as numbers', () => {
    const assets = [...seriesAssets('n9.1'), ...seriesAssets('n10.0'), ...seriesAssets('n8.1')]
    expect(resolveBtbnSeries(assets, [...builds], 'n9.0')).toBe('n10.0')
  })

  test('skips a series that is missing one of the builds', () => {
    const assets = [...seriesAssets('n9.1'), ...seriesAssets('n10.0').slice(0, 2)]
    expect(resolveBtbnSeries(assets, [...builds], 'n9.0')).toBe('n9.1')
  })

  test('never settles for master, GPL or shared builds', () => {
    const assets = [
      'ffmpeg-master-latest-linux64-lgpl.tar.xz',
      'ffmpeg-master-latest-linuxarm64-lgpl.tar.xz',
      'ffmpeg-master-latest-win64-lgpl.zip',
      'ffmpeg-n9.1-latest-linux64-gpl-9.1.tar.xz',
      'ffmpeg-n9.1-latest-linuxarm64-gpl-9.1.tar.xz',
      'ffmpeg-n9.1-latest-win64-gpl-9.1.zip',
      'ffmpeg-n9.1-latest-linux64-lgpl-shared-9.1.tar.xz',
      'ffmpeg-n9.1-latest-linuxarm64-lgpl-shared-9.1.tar.xz',
      'ffmpeg-n9.1-latest-win64-lgpl-shared-9.1.zip',
    ]
    expect(() => resolveBtbnSeries(assets, [...builds], 'n9.1')).toThrow(
      "BtbN's latest release has no LGPL release series for linux64, linuxarm64, win64",
    )
  })
})

describe('retry policy', () => {
  test('reads the last Retry-After given in seconds', () => {
    expect(parseRetryAfter('HTTP/2 429\r\nretry-after: 5\r\ncontent-length: 279\r\n')).toBe(5)
    expect(
      parseRetryAfter('HTTP/2 302\r\nRetry-After: 9\r\n\r\nHTTP/2 429\r\nRetry-After: 30\r\n'),
    ).toBe(30)
    expect(parseRetryAfter('retry-after: Sat, 05 Dec 2026 09:31:18 GMT\r\n')).toBeUndefined()
    expect(parseRetryAfter('content-length: 279\r\n')).toBeUndefined()
  })

  test('backs off on 429, server errors and failed transfers', () => {
    expect(retryDelaySeconds({ ok: false, status: 429 }, 1)).toBe(5)
    expect(retryDelaySeconds({ ok: false, status: 503 }, 2)).toBe(15)
    expect(retryDelaySeconds({ ok: false, status: 0 }, 3)).toBe(45)
    expect(retryDelaySeconds({ ok: false, status: 408 }, 4)).toBe(90)
    expect(retryDelaySeconds({ ok: false, status: 429 }, 5)).toBeUndefined()
  })

  test('waits as long as the host asks, up to a cap', () => {
    expect(retryDelaySeconds({ ok: false, retryAfterSeconds: 30, status: 429 }, 1)).toBe(30)
    expect(retryDelaySeconds({ ok: false, retryAfterSeconds: 5, status: 429 }, 2)).toBe(15)
    expect(retryDelaySeconds({ ok: false, retryAfterSeconds: 3_600, status: 429 }, 1)).toBe(120)
    expect(retryDelaySeconds({ ok: false, status: 429 }, 1, 1)).toBe(6)
  })

  test('does not ask again for an answer that cannot change', () => {
    for (const status of [400, 401, 403, 404, 410]) {
      expect(retryDelaySeconds({ ok: false, status }, 1)).toBeUndefined()
    }
  })
})

describe('staging from BtbN', () => {
  test('stages the pinned series and checks it against the published digest', async () => {
    const archive = archiveOf([
      'build/bin/ffmpeg.exe',
      'build/bin/ffprobe.exe',
      'build/bin/ffplay.exe',
    ])
    const name = 'ffmpeg-n9.1-latest-win64-lgpl-9.1.zip'
    const remote = host({
      [CHECKSUMS]: [checksumList({ [name]: archive })],
      [`${BTBN}/${name}`]: [archive],
    })
    const { dependencies, logs, outputRoot, warnings } = await staging({
      fetch: remote.fetch,
      series: 'n9.1',
      targets: [windows],
    })

    await stageFfmpeg(dependencies)

    expect(remote.requests).toEqual([CHECKSUMS, `${BTBN}/${name}`])
    expect((await readdir(join(outputRoot, 'windows', 'x64'))).sort()).toEqual([
      'ffmpeg.exe',
      'ffprobe.exe',
    ])
    expect(await Bun.file(join(outputRoot, 'windows', 'x64', 'ffmpeg.exe')).text()).toBe(
      'fixture build/bin/ffmpeg.exe',
    )
    expect(logs.join('\n')).toContain(`sha256 ${digestOf(archive)}`)
    expect(warnings).toEqual([])
  })

  test('stages the newest series and says so once the pinned one is gone', async () => {
    const archive = archiveOf(['ffmpeg.exe', 'ffprobe.exe'])
    const older = 'ffmpeg-n9.1-latest-win64-lgpl-9.1.zip'
    const newer = 'ffmpeg-n10.0-latest-win64-lgpl-10.0.zip'
    const remote = host({
      [CHECKSUMS]: [
        checksumList({
          'ffmpeg-master-latest-win64-lgpl.zip': archive,
          [older]: archive,
          [newer]: archive,
        }),
      ],
      [`${BTBN}/${newer}`]: [archive],
    })
    const summary = join(await temporary(), 'summary.md')
    const { dependencies, warnings } = await staging({
      env: { GITHUB_STEP_SUMMARY: summary },
      fetch: remote.fetch,
      series: 'n9.0',
      targets: [windows],
    })

    await stageFfmpeg(dependencies)

    const warning =
      'BtbN no longer publishes ffmpeg n9.0; staged n10.0 instead. Update SERIES in scripts/stage-ffmpeg.ts.'
    expect(remote.requests).toEqual([CHECKSUMS, `${BTBN}/${newer}`])
    expect(warnings).toEqual([`warning: ${warning}`])
    expect(await Bun.file(summary).text()).toContain(warning)
  })

  test('rereads the checksum list once when the release changed mid-download', async () => {
    const yesterday = archiveOf(['ffmpeg.exe', 'ffprobe.exe'], 'yesterday')
    const today = archiveOf(['ffmpeg.exe', 'ffprobe.exe'], 'today')
    const name = 'ffmpeg-n9.1-latest-win64-lgpl-9.1.zip'
    const remote = host({
      [CHECKSUMS]: [checksumList({ [name]: yesterday }), checksumList({ [name]: today })],
      [`${BTBN}/${name}`]: [today],
    })
    const { dependencies, outputRoot } = await staging({
      fetch: remote.fetch,
      series: 'n9.1',
      targets: [windows],
    })

    await stageFfmpeg(dependencies)

    expect(remote.requests).toEqual([CHECKSUMS, `${BTBN}/${name}`, CHECKSUMS, `${BTBN}/${name}`])
    expect(await Bun.file(join(outputRoot, 'windows', 'x64', 'ffmpeg.exe')).text()).toBe(
      'today ffmpeg.exe',
    )
  })

  test('rejects an archive that never matches the published digest', async () => {
    const name = 'ffmpeg-n9.1-latest-win64-lgpl-9.1.zip'
    const remote = host({
      [CHECKSUMS]: [checksumList({ [name]: archiveOf(['ffmpeg.exe'], 'published') })],
      [`${BTBN}/${name}`]: [archiveOf(['ffmpeg.exe', 'ffprobe.exe'], 'served')],
    })
    const { dependencies, sleeps, warnings } = await staging({
      fetch: remote.fetch,
      series: 'n9.1',
      targets: [windows],
    })

    await expect(stageFfmpeg(dependencies)).rejects.toThrow(
      'Failed to stage ffmpeg for 1 of 1 targets',
    )
    expect(remote.requests).toHaveLength(4)
    expect(sleeps).toEqual([])
    expect(warnings.at(-1)).toMatch(/has SHA-256 [0-9a-f]{64}, expected [0-9a-f]{64}$/)
  })

  test('gives up at once on a 404', async () => {
    const name = 'ffmpeg-n9.1-latest-win64-lgpl-9.1.zip'
    const remote = host({
      [CHECKSUMS]: [checksumList({ [name]: archiveOf(['ffmpeg.exe']) })],
      [`${BTBN}/${name}`]: [{ status: 404 }],
    })
    const { dependencies, sleeps, warnings } = await staging({
      fetch: remote.fetch,
      series: 'n9.1',
      targets: [windows],
    })

    await expect(stageFfmpeg(dependencies)).rejects.toThrow(
      'Failed to stage ffmpeg for 1 of 1 targets',
    )
    expect(remote.requests).toEqual([CHECKSUMS, `${BTBN}/${name}`])
    expect(sleeps).toEqual([])
    expect(warnings).toEqual([`Failed to download ${BTBN}/${name}: HTTP 404`])
  })

  test('retries a page served in place of the checksum list', async () => {
    const archive = archiveOf(['ffmpeg.exe', 'ffprobe.exe'])
    const name = 'ffmpeg-n9.1-latest-win64-lgpl-9.1.zip'
    const remote = host({
      [CHECKSUMS]: [
        new TextEncoder().encode('<html>checking your browser</html>'),
        checksumList({ [name]: archive }),
      ],
      [`${BTBN}/${name}`]: [archive],
    })
    const { dependencies, sleeps } = await staging({
      fetch: remote.fetch,
      series: 'n9.1',
      targets: [windows],
    })

    await stageFfmpeg(dependencies)

    expect(remote.requests).toEqual([CHECKSUMS, CHECKSUMS, `${BTBN}/${name}`])
    expect(sleeps).toEqual([5_000])
  })
})

describe('staging pinned archives', () => {
  const ffmpeg = archiveOf(['ffmpeg'])
  const ffprobe = archiveOf(['ffprobe', '__MACOSX/ffprobe'])
  const mac = (arch: 'arm64' | 'x64', pin: boolean): Target => ({
    arch,
    executables: ['ffmpeg', 'ffprobe'],
    platform: 'darwin',
    source: {
      pinned: [
        { url: `${MAC}/ffmpeg-${arch}.zip`, ...(pin ? { sha256: digestOf(ffmpeg) } : {}) },
        { url: `${MAC}/ffprobe-${arch}.zip`, ...(pin ? { sha256: digestOf(ffprobe) } : {}) },
      ],
    },
  })
  const everything = {
    [`${MAC}/ffmpeg-arm64.zip`]: [ffmpeg],
    [`${MAC}/ffprobe-arm64.zip`]: [ffprobe],
    [`${MAC}/ffmpeg-x64.zip`]: [ffmpeg],
    [`${MAC}/ffprobe-x64.zip`]: [ffprobe],
  }

  test('finds the binaries in a release archive with a directory named ffmpeg', async () => {
    const source = await temporary()
    await Bun.write(join(source, 'rawback'), 'fixture rawback')
    await Bun.write(join(source, 'ffmpeg', 'ffmpeg'), 'fixture ffmpeg')
    await Bun.write(join(source, 'ffmpeg', 'ffprobe'), 'fixture ffprobe')
    const packed = Bun.spawnSync(['tar', '-czf', 'release.tar.gz', 'rawback', 'ffmpeg'], {
      cwd: source,
    })
    expect(packed.exitCode).toBe(0)
    const release = await Bun.file(join(source, 'release.tar.gz')).bytes()
    const url = `${MAC}/release.tar.gz`
    const { dependencies, outputRoot } = await staging({
      fetch: host({ [url]: [release] }).fetch,
      targets: [
        {
          arch: 'arm64',
          executables: ['ffmpeg', 'ffprobe'],
          platform: 'darwin',
          source: { pinned: [{ sha256: digestOf(release), url }] },
        },
      ],
    })

    await stageFfmpeg(dependencies)

    const staged = join(outputRoot, 'darwin', 'arm64')
    expect((await readdir(staged)).sort()).toEqual(['ffmpeg', 'ffprobe'])
    expect(await Bun.file(join(staged, 'ffmpeg')).text()).toBe('fixture ffmpeg')
  })

  test('asks one host for one archive at a time', async () => {
    const remote = host(everything)
    const { dependencies, outputRoot, sleeps } = await staging({
      fetch: remote.fetch,
      targets: [mac('x64', true), mac('arm64', true)],
    })

    await stageFfmpeg(dependencies)

    expect(remote.requests).toHaveLength(4)
    expect(remote.mostAtOnce()).toBe(1)
    // The pause after each archive, and no backoff.
    expect(sleeps).toEqual([2_000, 2_000, 2_000, 2_000])
    for (const arch of ['x64', 'arm64']) {
      expect((await readdir(join(outputRoot, 'darwin', arch))).sort()).toEqual([
        'ffmpeg',
        'ffprobe',
      ])
    }
    expect(await Bun.file(join(outputRoot, 'darwin', 'x64', 'ffprobe')).text()).toBe(
      'fixture ffprobe',
    )
  })

  test('waits out a 429 for as long as the host asks', async () => {
    const remote = host({
      ...everything,
      [`${MAC}/ffmpeg-x64.zip`]: [
        { retryAfterSeconds: 30, status: 429 },
        { retryAfterSeconds: 5, status: 429 },
        ffmpeg,
      ],
    })
    const { dependencies, sleeps, warnings } = await staging({
      fetch: remote.fetch,
      targets: [mac('x64', true)],
    })

    await stageFfmpeg(dependencies)

    expect(remote.requests).toEqual([
      `${MAC}/ffmpeg-x64.zip`,
      `${MAC}/ffmpeg-x64.zip`,
      `${MAC}/ffmpeg-x64.zip`,
      `${MAC}/ffprobe-x64.zip`,
    ])
    expect(sleeps).toEqual([30_000, 15_000, 2_000, 2_000])
    expect(warnings).toEqual([
      `  retrying ${MAC}/ffmpeg-x64.zip in 30s: HTTP 429`,
      `  retrying ${MAC}/ffmpeg-x64.zip in 15s: HTTP 429`,
    ])
  })

  test('stops waiting on a host that keeps refusing', async () => {
    const refusal = [{ retryAfterSeconds: 120, status: 429 }]
    const remote = host({
      [`${MAC}/ffmpeg-x64.zip`]: refusal,
      [`${MAC}/ffmpeg-arm64.zip`]: refusal,
    })
    const { dependencies, sleeps, warnings } = await staging({
      fetch: remote.fetch,
      targets: [mac('x64', true), mac('arm64', true)],
    })

    await expect(stageFfmpeg(dependencies)).rejects.toThrow(
      'Failed to stage ffmpeg for 2 of 2 targets',
    )
    // Two waits of two minutes are the host's whole budget. Whichever target
    // reaches the host first spends it over three requests, and the other is
    // turned away after its first.
    const asked = (name: string) =>
      remote.requests.filter((request) => request === `${MAC}/${name}`).length
    expect(remote.requests).toHaveLength(4)
    expect([asked('ffmpeg-x64.zip'), asked('ffmpeg-arm64.zip')].sort()).toEqual([1, 3])
    expect(sleeps.filter((milliseconds) => milliseconds > 2_000)).toEqual([120_000, 120_000])
    expect(warnings.slice(-2)).toEqual([
      `Failed to download ${MAC}/ffmpeg-x64.zip: HTTP 429, and mac.example has already been waited on for 240s`,
      `Failed to download ${MAC}/ffmpeg-arm64.zip: HTTP 429, and mac.example has already been waited on for 240s`,
    ])
  })

  test('retries a page served under a 200, then reports it', async () => {
    const remote = host({
      ...everything,
      [`${MAC}/ffmpeg-x64.zip`]: [new TextEncoder().encode('<html>checking your browser</html>')],
    })
    const { dependencies, warnings } = await staging({
      fetch: remote.fetch,
      targets: [mac('x64', true)],
    })

    await expect(stageFfmpeg(dependencies)).rejects.toThrow(
      'Failed to stage ffmpeg for 1 of 1 targets',
    )
    expect(remote.requests).toHaveLength(5)
    expect(warnings.at(-1)).toBe(
      `Failed to download ${MAC}/ffmpeg-x64.zip: ${MAC}/ffmpeg-x64.zip did not return a zip archive`,
    )
  })

  test('rejects an archive that does not match its pin, without asking again', async () => {
    const remote = host({
      ...everything,
      [`${MAC}/ffmpeg-x64.zip`]: [archiveOf(['ffmpeg'], 'replaced upstream')],
    })
    const { dependencies, warnings } = await staging({
      fetch: remote.fetch,
      targets: [mac('x64', true)],
    })

    await expect(stageFfmpeg(dependencies)).rejects.toThrow(
      'Failed to stage ffmpeg for 1 of 1 targets',
    )
    expect(remote.requests).toEqual([`${MAC}/ffmpeg-x64.zip`])
    expect(warnings.at(-1)).toContain(`expected ${digestOf(ffmpeg)}`)
  })

  test('keeps pinned archives and stages the next run without the host', async () => {
    const cacheDir = join(await temporary(), 'cache')
    const first = host(everything)
    const one = await staging({ cacheDir, fetch: first.fetch, targets: [mac('x64', true)] })
    await stageFfmpeg(one.dependencies)
    expect(first.requests).toHaveLength(2)
    expect((await readdir(cacheDir)).sort()).toEqual(['ffmpeg-x64.zip', 'ffprobe-x64.zip'])

    const second = host({})
    const two = await staging({ cacheDir, fetch: second.fetch, targets: [mac('x64', true)] })
    await stageFfmpeg(two.dependencies)

    expect(second.requests).toEqual([])
    expect(two.sleeps).toEqual([])
    expect((await readdir(join(two.outputRoot, 'darwin', 'x64'))).sort()).toEqual([
      'ffmpeg',
      'ffprobe',
    ])
    expect(two.logs.join('\n')).toContain(`reused the kept copy of ${MAC}/ffmpeg-x64.zip`)
    // The kept copies outlive the run that used them.
    expect((await readdir(cacheDir)).sort()).toEqual(['ffmpeg-x64.zip', 'ffprobe-x64.zip'])
  })

  test('reads the cache directory from the environment', async () => {
    const cacheDir = join(await temporary(), 'cache')
    const remote = host(everything)
    const { dependencies } = await staging({
      env: { RAWBACK_FFMPEG_CACHE_DIR: cacheDir },
      fetch: remote.fetch,
      targets: [mac('arm64', true)],
    })

    await stageFfmpeg(dependencies)

    expect((await readdir(cacheDir)).sort()).toEqual(['ffmpeg-arm64.zip', 'ffprobe-arm64.zip'])
  })

  test('replaces a kept copy that no longer matches and drops what is no longer listed', async () => {
    const cacheDir = join(await temporary(), 'cache')
    await mkdir(cacheDir)
    await writeFile(join(cacheDir, 'ffmpeg-x64.zip'), archiveOf(['ffmpeg'], 'tampered'))
    await writeFile(join(cacheDir, 'ffprobe-x64.zip'), ffprobe)
    await writeFile(join(cacheDir, 'ffmpeg-an-older-version.zip'), ffmpeg)
    await writeFile(join(cacheDir, 'ffprobe-x64.zip.partial'), 'half a copy')
    const remote = host(everything)
    const { dependencies, warnings } = await staging({
      cacheDir,
      fetch: remote.fetch,
      targets: [mac('x64', true)],
    })

    await stageFfmpeg(dependencies)

    expect(remote.requests).toEqual([`${MAC}/ffmpeg-x64.zip`])
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toStartWith('  discarding cached ffmpeg-x64.zip: ')
    expect((await readdir(cacheDir)).sort()).toEqual(['ffmpeg-x64.zip', 'ffprobe-x64.zip'])
    expect(digestOf(await Bun.file(join(cacheDir, 'ffmpeg-x64.zip')).bytes())).toBe(
      digestOf(ffmpeg),
    )
  })

  test('keeps nothing that has no digest to check it by', async () => {
    const cacheDir = join(await temporary(), 'cache')
    const remote = host(everything)
    const { dependencies } = await staging({
      cacheDir,
      fetch: remote.fetch,
      targets: [mac('x64', false)],
    })

    await stageFfmpeg(dependencies)

    expect(remote.requests).toHaveLength(2)
    expect(await readdir(cacheDir).catch(() => [])).toEqual([])
  })
})
