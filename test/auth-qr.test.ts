import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { encode } from 'uqr'

import { describeSystem } from '../src/auth-qr.ts'
import { type AuthCommandDependencies, runAuth } from '../src/auth.ts'
import { readCredentials } from '../src/credentials.ts'
import { qrCells } from '../src/features/auth/qr-code.ts'

const directories: string[] = []

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { force: true, recursive: true })),
  )
})

type Answer = Record<string, unknown> | { httpStatus: number; reason: string }

const scanned = {
  status: 'scanned',
  matchCode: '47',
  scannedBy: { name: 'Ada', device: 'iPhone' },
  expiresInSeconds: 120,
}
const approved = {
  status: 'approved',
  user: { id: 7, name: 'Ada Lim', email: 'ada@example.com' },
  accessToken: 'access-token',
  refreshToken: 'refresh-token',
}

/** Plays the server: each code's answers in turn, repeating the last. */
async function harness(codes: Answer[][]) {
  const directory = await mkdtemp(join(tmpdir(), 'rawback-auth-qr-'))
  directories.push(directory)
  const stdout: string[] = []
  const stderr: string[] = []
  const bodies: unknown[] = []
  let clock = 0
  let code = -1
  let asked = 0

  const fetch = (async (input: Parameters<typeof globalThis.fetch>[0], init?: RequestInit) => {
    const { pathname } = new URL(input.toString())
    bodies.push(JSON.parse(String(init?.body)))
    if (pathname === '/api/v1/auth/qr/sessions') {
      code += 1
      asked = 0
      return Response.json(
        {
          code: 201,
          data: {
            sessionId: `code-${code}`,
            url: `https://rawback.app/qr/code-${code}`,
            pollToken: `poll-token-${code}`,
            expiresInSeconds: 120,
            pollIntervalSeconds: 2,
          },
          msg: '',
        },
        { status: 201 },
      )
    }
    expect(pathname).toBe(`/api/v1/auth/qr/sessions/code-${code}/poll`)
    const answers = codes[Math.min(code, codes.length - 1)] ?? []
    const answer = answers[Math.min(asked, answers.length - 1)] ?? {}
    asked += 1
    if ('httpStatus' in answer) {
      const status = Number(answer.httpStatus)
      return Response.json(
        { code: status, data: null, msg: 'refused', reason: answer.reason },
        { status },
      )
    }
    return Response.json({ code: 200, data: answer, msg: '' })
  }) as typeof globalThis.fetch

  const dependencies: AuthCommandDependencies = {
    configPath: join(directory, 'config.yml'),
    credentialsPath: join(directory, '.rawback', 'credentials.json'),
    fetch,
    now: () => clock,
    sleep: async (milliseconds) => {
      clock += milliseconds
    },
    open: async () => {
      throw new Error('The browser must stay closed')
    },
    operatingSystem: () => 'darwin',
    architecture: () => 'arm64',
    stdout: (message) => stdout.push(message),
    stderr: (message) => stderr.push(message),
  }
  return {
    run: () => runAuth({ force: true, qrcode: true }, dependencies),
    credentials: () => readCredentials(dependencies.credentialsPath as string),
    codes: () => code + 1,
    stdout,
    bodies,
  }
}

describe('rawback auth --qrcode', () => {
  test('signs in once the phone approves, showing the number to compare', async () => {
    const server = await harness([[{ status: 'pending' }, scanned, scanned, approved]])
    await server.run()

    expect(await server.credentials()).toEqual({
      token: 'access-token',
      refreshToken: 'refresh-token',
    })
    const output = server.stdout.join('\n')
    expect(output).toContain('https://rawback.app/qr/code-0')
    expect(output).toContain("Scanned by Ada's iPhone")
    expect(output.match(/47/g)).toHaveLength(1)
    expect(output).toContain('Authenticated as Ada Lim (ada@example.com).')
    expect(output).not.toContain('poll-token')
    expect(server.bodies[0]).toEqual({
      deviceName: 'Rawback CLI',
      operatingSystem: 'macOS (Apple silicon)',
    })
    expect(server.bodies[1]).toEqual({ pollToken: 'poll-token-0' })
  })

  test('signs nobody in when the phone declines', async () => {
    const server = await harness([[scanned, { status: 'denied' }]])
    await expect(server.run()).rejects.toThrow('Declined on your phone. Nobody was signed in.')
    expect(await server.credentials()).toBeNull()
  })

  test('replaces a code nobody scanned, then gives up after five', async () => {
    const renewed = await harness([[{ status: 'pending' }], [scanned, approved]])
    await renewed.run()
    expect(renewed.codes()).toBe(2)

    const alone = await harness([[{ status: 'pending' }]])
    await expect(alone.run()).rejects.toThrow('No one scanned the code for 10 minutes.')
    expect(alone.codes()).toBe(5)
  })

  test('does not start over once a phone has scanned', async () => {
    const server = await harness([[scanned, { httpStatus: 404, reason: 'qr_login_not_found' }]])
    await expect(server.run()).rejects.toThrow("The phone didn't answer in time.")
    expect(server.codes()).toBe(1)
  })

  test('keeps asking through a server hiccup but not a refusal', async () => {
    const hiccup = await harness([
      [{ httpStatus: 503, reason: 'qr_login_unavailable' }, scanned, approved],
    ])
    await hiccup.run()
    expect(await hiccup.credentials()).not.toBeNull()

    const refused = await harness([[scanned, { httpStatus: 403, reason: 'account_suspended' }]])
    await expect(refused.run()).rejects.toThrow('refused')
  })
})

test('names the computer for the phone', () => {
  expect(describeSystem('darwin', 'arm64')).toBe('macOS (Apple silicon)')
  expect(describeSystem('win32', 'x64')).toBe('Windows (x64)')
  expect(describeSystem('freebsd', 'x64')).toBe('freebsd (x64)')
})

test('draws the whole code in half blocks, clear of the mark', () => {
  const url = 'https://rawback.app/qr/7Kq2mXv9RbTz4LwEc8Hd'
  const { columns, rows } = qrCells(url)
  expect(columns).toBe(37)
  expect(rows).toHaveLength(19)

  const { data, size } = encode(url, { ecc: 'Q', border: 0 })
  const dark = '#0c0c0e'
  const drawn = rows.flatMap((runs) => {
    const cells = runs.flatMap((run) => [...run.text].map((text) => ({ ...run, text })))
    expect(cells).toHaveLength(columns)
    const half = (upper: boolean) =>
      cells.map(({ text, color, background }) =>
        text === '█' || ((text === '▀') === upper && text !== ' ') ? color : background,
      )
    return [half(true), half(false)]
  })
  let changed = 0
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if ((drawn[y + 2]?.[x + 2] === dark) === data[y]?.[x]) continue
      changed += 1
      expect(Math.max(Math.abs(x - 16), Math.abs(y - 16))).toBeLessThan(4)
    }
  }
  expect(changed).toBeGreaterThan(0)
})
