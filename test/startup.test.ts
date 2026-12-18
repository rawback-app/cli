import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const entrypoint = new URL('../src/index.ts', import.meta.url).pathname
const forbidSdk = new URL('./fixtures/forbid-sdk.ts', import.meta.url).pathname

const temporaryHomes: string[] = []

afterEach(() => {
  for (const directory of temporaryHomes.splice(0)) {
    rmSync(directory, { force: true, recursive: true })
  }
})

/** Runs the CLI with a preload that throws as soon as `@rawback/sdk` loads. */
function runWithoutSdk(...args: string[]) {
  const home = mkdtempSync(join(tmpdir(), 'rawback-startup-'))
  temporaryHomes.push(home)
  const result = Bun.spawnSync([process.execPath, '--preload', forbidSdk, entrypoint, ...args], {
    env: { ...process.env, HOME: home },
    stderr: 'pipe',
    stdout: 'pipe',
  })
  return { exitCode: result.exitCode, stderr: result.stderr.toString() }
}

// Loading the SDK costs more than the rest of startup together, and these
// paths never talk to the server. A static import of an SDK-backed module on
// the way to them makes this fail.
describe('startup', () => {
  test.each([['--version'], ['--help'], ['journey', '--help'], []])(
    'rawback %p does not load the SDK',
    (...args: string[]) => {
      const result = runWithoutSdk(...args)

      expect(result.stderr).not.toContain('@rawback/sdk was loaded')
      expect(result.exitCode).toBe(0)
    },
  )

  test('the guard trips when a command does load the SDK', () => {
    const result = runWithoutSdk('auth', 'status')

    expect(result.stderr).toContain('@rawback/sdk was loaded')
  })
})
