import {
  type ApprovedDeviceResponse,
  isRetriablePollError,
  parseApprovedDeviceResponse,
  retryAfterMilliseconds,
} from './auth-session.ts'
import type { AuthCommandDependencies } from './auth.ts'
import type { RawbackClient } from './client.ts'
import { type QrCells, qrCells } from './features/auth/qr-code.ts'
import { type QrScreenState, showQrScreen } from './features/auth/qr-screen.tsx'
import { type ApiEnvelope, HttpError } from './http.ts'
import { sanitizeCell } from './ui/format.ts'
import type { CommandOutput } from './ui/output.tsx'

/** Codes shown one after another before giving up: ten minutes. */
const MAX_CODES = 5
/** Kept trying past a code's end when the last answer was a network error. */
const GRACE_MILLISECONDS = 10_000
/** Waits before a code that could not be made is asked for again. */
const CREATE_RETRY_DELAYS = [1_000, 2_000] as const
/** The longest account and phone names the terminal repeats. */
const MAX_NAME_LENGTH = 40

const NOBODY_SCANNED =
  'No one scanned the code for 10 minutes. Run rawback auth --qrcode to try again.'
const NOT_ANSWERED =
  "The phone didn't answer in time. Nobody was signed in. Run rawback auth --qrcode to try again."

interface QrSession {
  sessionId: string
  url: string
  pollToken: string
  expiresInSeconds: number
  pollIntervalSeconds: number
}

type QrPoll =
  | { status: 'pending' | 'denied' }
  | { status: 'scanned'; matchCode: string; scannedBy: string; expiresInSeconds?: number }
  | { status: 'approved'; approved: ApprovedDeviceResponse }

const SYSTEMS: Partial<Record<NodeJS.Platform, string>> = {
  darwin: 'macOS',
  linux: 'Linux',
  win32: 'Windows',
}

/** The computer as the phone names it, e.g. "macOS (Apple silicon)". */
export function describeSystem(system: string, architecture: string): string {
  const name = SYSTEMS[system as NodeJS.Platform] ?? system
  return system === 'darwin' && architecture === 'arm64'
    ? `${name} (Apple silicon)`
    : `${name} (${architecture})`
}

/**
 * Shows a code for a phone that is already signed in to scan. After the scan
 * the terminal and the phone show the same number, and approving on the phone
 * signs the CLI in. A code nobody scanned is replaced as it runs out.
 */
export async function signInWithQrCode(
  client: RawbackClient,
  ui: CommandOutput,
  dependencies: AuthCommandDependencies,
): Promise<ApprovedDeviceResponse> {
  const now = dependencies.now ?? Date.now
  const sleep = dependencies.sleep ?? ((milliseconds: number) => Bun.sleep(milliseconds))
  const screen = showQrScreen(ui, now)

  try {
    for (let shown = 0; shown < MAX_CODES; shown += 1) {
      const session = await createSession(client, dependencies, now, sleep)
      const cells: QrCells = qrCells(session.url)
      let endsAt = now() + session.expiresInSeconds * 1_000
      let state: QrScreenState = { phase: 'code', url: session.url, cells, endsAt }
      screen.show(state)

      while (true) {
        await sleep(session.pollIntervalSeconds * 1_000)
        // Asked once more after the time was up, so a scan in the last second
        // is not lost to a new code.
        const over = now() >= endsAt
        let data: unknown
        try {
          data = await poll(client, session)
        } catch (error) {
          if (error instanceof HttpError && error.status === 404) {
            if (state.phase === 'scanned') throw new Error(NOT_ANSWERED, { cause: error })
            break
          }
          if (!canAskAgain(error) || now() > endsAt + GRACE_MILLISECONDS) throw error
          await sleep(retryAfterMilliseconds(error, 0, now))
          continue
        }

        // Read outside the retry: the server hands the session out once, so an
        // answer that makes no sense must not be waited out as a lost one.
        const answer = parsePoll(data)

        if (answer.status === 'approved') return answer.approved
        if (answer.status === 'denied') {
          throw new Error('Declined on your phone. Nobody was signed in.')
        }
        if (answer.status === 'scanned') {
          if (answer.expiresInSeconds !== undefined) {
            endsAt = now() + answer.expiresInSeconds * 1_000
          }
          if (state.phase !== 'scanned') {
            state = {
              phase: 'scanned',
              matchCode: answer.matchCode,
              scannedBy: answer.scannedBy,
            }
            screen.show(state)
          }
          continue
        }
        // A scanned code is never swapped for another one.
        if (state.phase === 'scanned') {
          if (now() > endsAt + GRACE_MILLISECONDS) throw new Error(NOT_ANSWERED)
          continue
        }
        if (over) break
      }
    }
    throw new Error(NOBODY_SCANNED)
  } finally {
    await screen.stop()
  }
}

/** A server failure, a network error, or being asked to slow down. */
function canAskAgain(error: unknown): boolean {
  return (error instanceof HttpError && error.status === 429) || isRetriablePollError(error)
}

async function createSession(
  client: RawbackClient,
  dependencies: AuthCommandDependencies,
  now: () => number,
  sleep: (milliseconds: number) => Promise<unknown>,
): Promise<QrSession> {
  const body = {
    deviceName: 'Rawback CLI',
    operatingSystem: describeSystem(
      dependencies.operatingSystem?.() ?? process.platform,
      dependencies.architecture?.() ?? process.arch,
    ),
  }
  for (let attempt = 0; ; attempt += 1) {
    let envelope: ApiEnvelope<unknown>
    try {
      envelope = await client.http.requestJson<ApiEnvelope<unknown>>('/api/v1/auth/qr/sessions', {
        authenticated: false,
        body,
        method: 'POST',
      })
    } catch (error) {
      const delay = CREATE_RETRY_DELAYS[attempt]
      if (delay === undefined || !canAskAgain(error)) throw error
      await sleep(retryAfterMilliseconds(error, delay, now))
      continue
    }
    return parseSession(envelope.data)
  }
}

async function poll(client: RawbackClient, session: QrSession): Promise<unknown> {
  const envelope = await client.http.requestJson<ApiEnvelope<unknown>>(
    `/api/v1/auth/qr/sessions/${encodeURIComponent(session.sessionId)}/poll`,
    { authenticated: false, body: { pollToken: session.pollToken }, method: 'POST' },
  )
  return envelope.data
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
}

const filled = (value: unknown): value is string => typeof value === 'string' && value.length > 0
const positive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0

function parseSession(value: unknown): QrSession {
  const { sessionId, url, pollToken, expiresInSeconds, pollIntervalSeconds } = record(value)
  if (
    !filled(sessionId) ||
    !filled(url) ||
    !URL.canParse(url) ||
    !filled(pollToken) ||
    !positive(expiresInSeconds) ||
    !positive(pollIntervalSeconds)
  ) {
    throw new Error('The QR code response was invalid')
  }
  return { sessionId, url, pollToken, expiresInSeconds, pollIntervalSeconds }
}

function parsePoll(value: unknown): QrPoll {
  const data = record(value)
  switch (data.status) {
    case 'pending':
    case 'denied':
      return { status: data.status }
    case 'scanned': {
      const { name, device } = record(data.scannedBy)
      // Drawn in blocks, which only exist for digits.
      if (!filled(data.matchCode) || !/^\d{1,4}$/.test(data.matchCode)) break
      return {
        status: 'scanned',
        matchCode: data.matchCode,
        scannedBy: scanner(name, device),
        ...(positive(data.expiresInSeconds) ? { expiresInSeconds: data.expiresInSeconds } : {}),
      }
    }
    case 'approved':
      return { status: 'approved', approved: parseApprovedDeviceResponse(data) }
  }
  throw new Error('The QR code sign-in response was invalid')
}

/**
 * "Ada's iPhone", or as much of it as the server knows. Whoever scans the code
 * chose both words, so nothing in them may move the cursor or start a line.
 */
function scanner(name: unknown, device: unknown): string {
  const owner = plain(name)
  const phone = plain(device)
  if (owner) return `${owner}'s ${phone || 'phone'}`
  return phone || 'your phone'
}

function plain(value: unknown): string {
  if (typeof value !== 'string') return ''
  const text = sanitizeCell(value.replace(/\p{Cc}/gu, ' ').replace(/\p{Cf}/gu, ''))
  return [...text].slice(0, MAX_NAME_LENGTH).join('')
}
