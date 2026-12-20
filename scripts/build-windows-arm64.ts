import { join } from 'node:path'

const artifactDirectory = join(import.meta.dir, '..', '.release-artifacts')
const archivePath = join(artifactDirectory, 'rawback_Windows_arm64.zip')
const executablePath = join(artifactDirectory, 'aot', 'windows', 'arm64', 'rawback.exe')
const exiftoolPath = join(artifactDirectory, 'exiftool', 'windows', 'exiftool.exe')

if (!(await Bun.file(executablePath).exists())) {
  throw new Error(
    `Missing Windows arm64 AOT binary at ${executablePath}. Build it on a Windows arm64 runner with bun run scripts/compile-aot.ts`,
  )
}

await Bun.Archive.write(archivePath, {
  'rawback.exe': Bun.file(executablePath),
  'exiftool/exiftool.exe': Bun.file(exiftoolPath),
})
console.log(`Created ${archivePath}`)
