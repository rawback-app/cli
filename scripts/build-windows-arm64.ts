import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const artifactDirectory = join(import.meta.dir, '..', '.release-artifacts')
const archivePath = join(artifactDirectory, 'rawback_Windows_arm64.zip')
const temporaryDirectory = await mkdtemp(join(tmpdir(), 'rawback-windows-arm64-'))
const executablePath = join(temporaryDirectory, 'rawback.exe')
const exiftoolPath = join(artifactDirectory, 'exiftool', 'windows', 'exiftool.exe')

try {
  // Cross-compiled on the Linux release runner, so this stays on the JIT
  // executable: bun compile (AOT) only builds for the host platform.
  const result = await Bun.build({
    entrypoints: [join(import.meta.dir, '..', 'src', 'index.ts')],
    bytecode: true,
    compile: {
      target: 'bun-windows-arm64',
      outfile: executablePath,
      trim: true,
    },
    external: ['cpu-features'],
    format: 'esm',
    minify: true,
  })

  if (!result.success) {
    for (const log of result.logs) {
      console.error(log)
    }

    throw new Error('Failed to build the Windows arm64 executable')
  }

  await Bun.Archive.write(archivePath, {
    'rawback.exe': Bun.file(executablePath),
    'exiftool/exiftool.exe': Bun.file(exiftoolPath),
  })
  console.log(`Created ${archivePath}`)
} finally {
  await rm(temporaryDirectory, { recursive: true, force: true })
}
