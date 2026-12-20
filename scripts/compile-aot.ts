import { chmod, mkdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'

const root = join(import.meta.dir, '..')
const hostOS =
  process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'darwin' : 'linux'
const hostArch = process.arch === 'arm64' ? 'arm64' : 'x64'
const binaryName = hostOS === 'windows' ? 'rawback.exe' : 'rawback'

function argument(name: string): string | undefined {
  const index = process.argv.indexOf(name)
  if (index === -1) return undefined
  return process.argv[index + 1]
}

const outfile =
  argument('--outfile') ?? join(root, '.release-artifacts', 'aot', hostOS, hostArch, binaryName)

await mkdir(dirname(outfile), { recursive: true })

const child = Bun.spawn(
  [
    'bun',
    'compile',
    '--minify',
    '--trim',
    '--format=esm',
    '--external',
    'cpu-features',
    '--outfile',
    outfile,
    join(root, 'src', 'index.ts'),
  ],
  { cwd: root, stderr: 'inherit', stdout: 'inherit' },
)

if ((await child.exited) !== 0) {
  throw new Error(`AOT compile failed for ${hostOS}/${hostArch}`)
}

if (hostOS !== 'windows') {
  await chmod(outfile, 0o755)
}

console.log(`Compiled AOT ${hostOS}/${hostArch} -> ${outfile}`)
