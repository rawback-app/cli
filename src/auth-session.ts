import { HttpError, JsonResponseError } from './http.ts'

/** What the browser and the QR code sign-in share: the approved answer and its retries. */

const MAX_RETRY_AFTER_MILLISECONDS = 10_000

export interface LoginUser {
  id: number
  name: string
  email: string
}

export interface ApprovedDeviceResponse {
  user: LoginUser
  accessToken: string
  refreshToken: string
}

export function parseApprovedDeviceResponse(
  value: Record<string, unknown>,
): ApprovedDeviceResponse {
  const user = value.user
  if (
    typeof user !== 'object' ||
    user === null ||
    !('id' in user) ||
    typeof user.id !== 'number' ||
    !('name' in user) ||
    typeof user.name !== 'string' ||
    !('email' in user) ||
    typeof user.email !== 'string' ||
    typeof value.accessToken !== 'string' ||
    value.accessToken.length === 0 ||
    typeof value.refreshToken !== 'string' ||
    value.refreshToken.length === 0
  ) {
    throw new Error(
      'The approved device response did not contain valid user information and tokens',
    )
  }
  return {
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
    },
    accessToken: value.accessToken,
    refreshToken: value.refreshToken,
  }
}

export function isRetriablePollError(error: unknown): boolean {
  if (error instanceof HttpError) {
    return error.status >= 500
  }
  return !(error instanceof JsonResponseError)
}

export function retryAfterMilliseconds(
  error: unknown,
  fallback: number,
  now: () => number,
): number {
  if (!(error instanceof HttpError)) {
    return fallback
  }

  const value = error.headers.get('retry-after')?.trim()
  if (!value) {
    return fallback
  }

  const seconds = Number(value)
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(seconds * 1_000, MAX_RETRY_AFTER_MILLISECONDS)
  }

  const retryAt = Date.parse(value)
  if (!Number.isFinite(retryAt)) {
    return fallback
  }
  return Math.min(Math.max(retryAt - now(), 0), MAX_RETRY_AFTER_MILLISECONDS)
}
