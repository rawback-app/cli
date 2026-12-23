import { afterEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { RawbackHttpError } from '@rawback/sdk'

import packageJson from '../package.json' with { type: 'json' }
import { describeError } from '../src/cli.ts'

const entrypoint = new URL('../src/index.ts', import.meta.url).pathname

const temporaryHomes: string[] = []

/**
 * Every invocation gets an empty home, so these tests never read the
 * developer's real credentials and the first-run config bootstrap writes into a
 * temporary directory instead of `~/.rawback`.
 */
function emptyHome(): string {
  const directory = mkdtempSync(join(tmpdir(), 'rawback-cli-'))
  temporaryHomes.push(directory)
  return directory
}

afterEach(() => {
  for (const directory of temporaryHomes.splice(0)) {
    rmSync(directory, { force: true, recursive: true })
  }
})

function runCli(...args: string[]) {
  const result = Bun.spawnSync([process.execPath, 'run', entrypoint, ...args], {
    env: { ...process.env, HOME: emptyHome() },
    stderr: 'pipe',
    stdout: 'pipe',
  })

  return {
    exitCode: result.exitCode,
    stderr: result.stderr.toString(),
    stdout: result.stdout.toString(),
  }
}

describe('rawback CLI', () => {
  test('documents system-first video tool lookup', () => {
    const result = runCli('videos', 'upload', '--help')

    expect(result.exitCode).toBe(0)
    expect(result.stderr).toBe('')
    expect(result.stdout).toContain('rawback videos upload --file <path> [options]')
    expect(result.stdout.replace(/\s+/g, ' ')).toContain(
      'Uses ffmpeg and ffprobe from PATH first, falling back to each bundled tool when missing.',
    )
  })

  test('shows help with no arguments', () => {
    const result = runCli()

    expect(result.exitCode).toBe(0)
    expect(result.stderr).toBe('')
    expect(result.stdout).toContain('rawback [options]')
    expect(result.stdout).toContain('Rawback CLI for humans and AI agents')
    expect(result.stdout).toContain('auth [subcommand]')
    expect(result.stdout).toContain('credentials <subcommand> [id]')
    expect(result.stdout).toContain('photos')
    expect(result.stdout).toContain('journey')
    expect(result.stdout).toContain('shares')
    expect(result.stdout).toContain('uploads')
    expect(result.stdout).toContain('usage')
    expect(result.stdout).toContain('pricing')
    expect(result.stdout).toContain('web')
    expect(result.stdout).toContain('social')
  })

  test.each(['--help', '-h'])('shows help for %s', (flag) => {
    const result = runCli(flag)

    expect(result.exitCode).toBe(0)
    expect(result.stderr).toBe('')
    expect(result.stdout).toContain('rawback [options]')
  })

  test.each(['--version', '-V'])('shows the package version for %s', (flag) => {
    const result = runCli(flag)

    expect(result.exitCode).toBe(0)
    expect(result.stderr).toBe('')
    expect(result.stdout.trim()).toBe(packageJson.version)
  })

  test('rejects unknown options', () => {
    const result = runCli('--unknown')

    expect(result.exitCode).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain('Unknown argument: unknown')
    expect(result.stderr).toContain("Hint: Run 'rawback --help' for usage.")
  })

  test('rejects unknown commands', () => {
    const result = runCli('unknown')

    expect(result.exitCode).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain('Unknown argument: unknown')
  })

  test('documents device authentication options', () => {
    const result = runCli('auth', '--help')

    expect(result.exitCode).toBe(0)
    expect(result.stderr).toBe('')
    expect(result.stdout).toContain('--force')
    expect(result.stdout).toContain('--qrcode')
    expect(result.stdout).not.toContain('--email')
    expect(result.stdout).not.toContain('--password')
  })

  test.each(['--force', '--qrcode'])('rejects %s for auth status', (option) => {
    const result = runCli('auth', 'status', option)

    expect(result.exitCode).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain('does not accept login options')
  })

  test.each(['credentials', 'cred'])('documents SFTP options through %s', (command) => {
    const result = runCli(command, 'add', '--help')

    expect(result.exitCode).toBe(0)
    expect(result.stderr).toBe('')
    expect(result.stdout).toContain('manage SFTP credentials')
    expect(result.stdout).toContain('choices: "list", "add"')
    expect(result.stdout).toContain('"delete", "del"')
    expect(result.stdout).toContain('--name')
    expect(result.stdout).not.toContain('--password')
    expect(result.stdout).toContain('--force')
    expect(result.stdout).toContain('--json')
  })

  test('rejects custom SFTP passwords without making a request', () => {
    const result = runCli('cred', 'add', '--name', 'Camera', '--password', 'custom-password')

    expect(result.exitCode).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain('Unknown argument: password')
    expect(result.stderr).not.toContain('unauthorized')
  })

  test('rejects options that do not belong to list without making a request', () => {
    const result = runCli('cred', 'list', '--force')

    expect(result.exitCode).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain('cred list only accepts --json')
    expect(result.stderr).not.toContain('unauthorized')
  })

  test('requires an ID for delete aliases', () => {
    for (const subcommand of ['delete', 'del']) {
      const result = runCli('cred', subcommand)

      expect(result.exitCode).toBe(1)
      expect(result.stdout).toBe('')
      expect(result.stderr).toContain(`cred ${subcommand} requires a credential ID`)
      expect(result.stderr).not.toContain('unauthorized')
    }
  })

  test('rejects an ID and force option for add', () => {
    const result = runCli('credentials', 'add', '7', '--force')

    expect(result.exitCode).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain('cred add does not accept an ID or --force')
    expect(result.stderr).not.toContain('unauthorized')
  })
})

describe('describeError', () => {
  test('appends the trace ID of a failed request', () => {
    const error = new RawbackHttpError(
      500,
      'https://api.rawback.app/api/v1/photos',
      new Headers({ 'x-trace-id': '0af7651916cd43dd8448eb211c80319c' }),
      { code: 500, msg: 'upload failed' },
    )
    expect(describeError(error)).toBe('upload failed Trace ID: 0af7651916cd43dd8448eb211c80319c.')
  })

  test('does not repeat a trace ID the message already carries', () => {
    const error = new RawbackHttpError(
      503,
      'https://api.rawback.app/api/v1/photos',
      new Headers({ 'x-trace-id': 'abc123' }),
      { code: 503, msg: 'failed. Trace ID: abc123.' },
    )
    expect(describeError(error)).toBe('failed. Trace ID: abc123.')
  })

  test('passes through errors without a trace ID', () => {
    expect(describeError(new Error('plain failure'))).toBe('plain failure')
    expect(describeError('not an error')).toBe('not an error')
  })
})

describe('rawback failure hints', () => {
  test('tells the user to sign in again when the session has expired', async () => {
    // The API's real answer to an expired session, refresh included: HTTP 401
    // with a REST envelope, which the SDK can only call "GraphQL request failed".
    const server = Bun.serve({
      port: 0,
      hostname: '127.0.0.1',
      fetch(request) {
        const headers = { 'x-trace-id': '07aef34d367806fbbef36b76e86a6582' }
        const msg = new URL(request.url).pathname.endsWith('/auth/refresh')
          ? 'invalid refresh token'
          : 'token has expired'
        return Response.json({ code: 401, data: null, msg }, { status: 401, headers })
      },
    })
    try {
      const home = emptyHome()
      mkdirSync(join(home, '.rawback'), { recursive: true })
      writeFileSync(
        join(home, '.rawback', 'config.yml'),
        `apiHost: http://127.0.0.1:${server.port}\n`,
      )
      writeFileSync(
        join(home, '.rawback', 'credentials.json'),
        JSON.stringify({ version: 2, token: 'expired', refreshToken: 'expired' }),
        { mode: 0o600 },
      )
      const child = Bun.spawn([process.execPath, 'run', entrypoint, 'memory'], {
        env: { ...process.env, HOME: home, NO_COLOR: '1' },
        stderr: 'pipe',
        stdout: 'pipe',
      })
      const [exitCode, stderr] = await Promise.all([
        child.exited,
        new Response(child.stderr).text(),
      ])

      expect(exitCode).toBe(1)
      expect(stderr).toContain('Your Rawback session has expired or was signed out.')
      expect(stderr).toContain('07aef34d367806fbbef36b76e86a6582')
      expect(stderr).toContain("Hint: Run 'rawback auth --force' to sign in again.")
      expect(stderr).not.toContain('GraphQL request failed')
    } finally {
      await server.stop(true)
    }
  })
})

describe('rawback photos check CLI', () => {
  test('documents check options', () => {
    const result = runCli('photos', 'check', '--help')

    expect(result.exitCode).toBe(0)
    expect(result.stderr).toBe('')
    expect(result.stdout).toContain('already in Rawback')
    expect(result.stdout).toContain('--path')
    expect(result.stdout).toContain('image/RAW file')
    expect(result.stdout).toContain('--json')
  })

  test('requires a check path before reading local files', () => {
    const result = runCli('photos', 'check')

    expect(result.exitCode).toBe(1)
    expect(result.stderr).toContain('Missing required argument: path')
  })
})

describe('rawback photos upload CLI', () => {
  test('documents upload options', () => {
    const result = runCli('photos', 'upload', '--help')

    expect(result.exitCode).toBe(0)
    expect(result.stderr).toBe('')
    expect(result.stdout).toContain('--path')
    expect(result.stdout).toContain('image/RAW file')
    expect(result.stdout).toContain('--concurrency')
    expect(result.stdout).toContain('parallel SFTP transfers')
    expect(result.stdout).toContain('--dry-run')
    expect(result.stdout).toContain('--recheck')
    expect(result.stdout).toContain('ask the server about every')
  })

  test('requires an upload path before running preflight', () => {
    const result = runCli('photos', 'upload')

    expect(result.exitCode).toBe(1)
    expect(result.stderr).toContain('Missing required argument: path')
  })

  test.each(['0', '17', '1.5'])('rejects invalid upload concurrency %s', (concurrency) => {
    const result = runCli('photos', 'upload', '--path', '.', '--concurrency', concurrency)

    expect(result.exitCode).toBe(1)
    expect(result.stderr).toContain('integer between 1 and 16')
  })
})

describe('path option home expansion', () => {
  test('expands a leading tilde the shell left inside --file=~/…', () => {
    const result = runCli('videos', 'upload', '--file=~/missing.mp4')

    expect(result.exitCode).toBe(1)
    expect(result.stderr).toContain('ENOENT')
    expect(result.stderr).not.toContain('~')
  })
})

describe('video command help and validation', () => {
  test('documents automatic extraction and repair', () => {
    const upload = runCli('videos', 'upload', '--help')
    expect(upload.exitCode).toBe(0)
    expect(upload.stdout).toContain('--transcript')
    expect(upload.stdout).toContain('WebP')
    expect(upload.stdout).not.toContain('cannot be added later')
    const repair = runCli('videos', 'repair', '--help')
    expect(repair.exitCode).toBe(0)
    for (const option of ['--id', '--file', '--thumbnail', '--transcript', '--json'])
      expect(repair.stdout).toContain(option)
  })
  test.each(['0', '-1', '1.5', 'NaN'])('rejects repair id %s before file access', (id) => {
    const result = runCli('videos', 'repair', '--id', id, '--file', '/missing.mp4')
    expect(result.exitCode).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain('--id must be a positive integer')
  })
  test('documents the bilingual text, hashtag and link options of update', () => {
    const update = runCli('videos', 'update', '--help')
    expect(update.exitCode).toBe(0)
    for (const option of [
      '--title-zh',
      '--description-zh',
      '--hashtag',
      '--clear-hashtags',
      '--link',
      '--clear-links',
    ])
      expect(update.stdout).toContain(option)
  })
  test('documents subtitle and audio commands', () => {
    const subtitle = runCli('videos', 'subtitle', 'view', '--help')
    expect(subtitle.exitCode).toBe(0)
    for (const option of ['--language', '--format', '--output'])
      expect(subtitle.stdout).toContain(option)
    const audio = runCli('videos', 'audio', 'upload', '--help')
    expect(audio.exitCode).toBe(0)
    for (const option of ['--language', '--file', '--label']) expect(audio.stdout).toContain(option)
    const get = runCli('videos', 'get', '--help')
    expect(get.exitCode).toBe(0)
  })
  test('rejects an unknown subtitle language before any request', () => {
    const result = runCli('videos', 'subtitle', 'delete', '--id', '7', '--language', 'fr')
    expect(result.exitCode).toBe(1)
    expect(result.stderr).toContain('--language must be en or zh')
  })
  test('requires a nonempty original file', () => {
    const missing = runCli('videos', 'repair', '--id', '7')
    expect(missing.exitCode).toBe(1)
    expect(missing.stderr).toContain('file')
    const empty = runCli('videos', 'repair', '--id', '7', '--file=')
    expect(empty.exitCode).toBe(1)
    expect(empty.stderr).toContain('--file must not be empty')
  })
})
