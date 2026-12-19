import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const root = join(import.meta.dir, '..')
const checksumsPath = join(root, 'dist', 'checksums.txt')
const caskPath = join(root, 'dist', 'rawback.rb')

const archives = {
  darwinX64: 'rawback_Darwin_x86_64.tar.gz',
  darwinArm64: 'rawback_Darwin_arm64.tar.gz',
  linuxX64: 'rawback_Linux_x86_64.tar.gz',
  linuxArm64: 'rawback_Linux_arm64.tar.gz',
} as const

function checksumFor(checksums: string, filename: string): string {
  const line = checksums
    .split('\n')
    .map((entry) => entry.trim())
    .find((entry) => entry.endsWith(` ${filename}`) || entry.endsWith(` *${filename}`))
  const digest = line?.split(/\s+/)[0]
  if (!digest) throw new Error(`Missing checksum for ${filename}`)
  return digest
}

export function renderCask(version: string, checksums: string): string {
  return `# This file was generated on release. DO NOT EDIT.
cask "rawback" do
  version "${version}"

  on_macos do
    on_intel do
      sha256 "${checksumFor(checksums, archives.darwinX64)}"
      url "https://github.com/rawback-app/cli/releases/download/v#{version}/${archives.darwinX64}"
    end
    on_arm do
      sha256 "${checksumFor(checksums, archives.darwinArm64)}"
      url "https://github.com/rawback-app/cli/releases/download/v#{version}/${archives.darwinArm64}"
    end
  end

  on_linux do
    on_intel do
      sha256 "${checksumFor(checksums, archives.linuxX64)}"
      url "https://github.com/rawback-app/cli/releases/download/v#{version}/${archives.linuxX64}"
    end
    on_arm do
      sha256 "${checksumFor(checksums, archives.linuxArm64)}"
      url "https://github.com/rawback-app/cli/releases/download/v#{version}/${archives.linuxArm64}"
    end
  end

  name "rawback"
  desc "Rawback CLI for managing photo libraries and uploads"
  homepage "https://rawback.app"

  livecheck do
    skip "Auto-generated on release."
  end

  binary "rawback"

  # No zap stanza required

  caveats <<~EOS
    Authenticate after installation:
      rawback auth

    View available commands with:
      rawback --help
  EOS
end
`
}

async function publish(cask: string, token: string): Promise<void> {
  const work = join(root, '.release-artifacts', 'homebrew-tap')
  await mkdir(work, { recursive: true })
  const clone = Bun.spawn(
    [
      'git',
      'clone',
      '--depth',
      '1',
      `https://x-access-token:${token}@github.com/rawback-app/homebrew-tap.git`,
      work,
    ],
    { stderr: 'inherit', stdout: 'inherit' },
  )
  if ((await clone.exited) !== 0) throw new Error('Unable to clone the Homebrew tap')

  await mkdir(join(work, 'Casks'), { recursive: true })
  await writeFile(join(work, 'Casks', 'rawback.rb'), cask)

  const commands = [
    ['git', '-C', work, 'config', 'user.name', 'github-actions[bot]'],
    [
      'git',
      '-C',
      work,
      'config',
      'user.email',
      '41898282+github-actions[bot]@users.noreply.github.com',
    ],
    ['git', '-C', work, 'add', 'Casks/rawback.rb'],
    ['git', '-C', work, 'commit', '-m', 'Brew cask update for rawback'],
    ['git', '-C', work, 'push', 'origin', 'HEAD'],
  ]
  for (const command of commands) {
    const child = Bun.spawn(command, { stderr: 'inherit', stdout: 'inherit' })
    if ((await child.exited) !== 0) {
      if (command.includes('commit')) {
        const status = Bun.spawn(['git', '-C', work, 'status', '--porcelain'], { stdout: 'pipe' })
        const output = await new Response(status.stdout).text()
        if (output.trim() === '') {
          console.log('Homebrew cask already matches this release')
          return
        }
      }
      throw new Error(`Homebrew tap update failed: ${command.join(' ')}`)
    }
  }
}

if (import.meta.main) {
  const publishTap = process.argv.includes('--publish')
  const version = (await Bun.file(join(root, 'package.json')).json()).version as string
  const checksums = await readFile(checksumsPath, 'utf8')
  const cask = renderCask(version, checksums)
  await writeFile(caskPath, cask)
  console.log(`Wrote ${caskPath}`)

  if (publishTap) {
    const token = process.env.HOMEBREW_TAP_GITHUB_TOKEN
    if (!token) throw new Error('HOMEBREW_TAP_GITHUB_TOKEN is required to publish the cask')
    await publish(cask, token)
  }
}
