import { Box, Text } from 'ink'

import { ActivityView } from '../../ui/components.tsx'
import type { CommandOutput } from '../../ui/output.tsx'
import type { QrCells } from './qr-code.ts'

/** The narrowest terminal that fits the steps beside the code. */
const STEPS_WIDTH = 31
const GAP = 3
/** Rows of the steps and the countdown when they go under the code. */
const STACKED_ROWS = 6

const IRIS = '#c4c3ff'

export type QrScreenState =
  | { phase: 'code'; url: string; cells: QrCells; endsAt: number }
  | { phase: 'scanned'; matchCode: string; scannedBy: string }

export interface QrScreen {
  show(state: QrScreenState): void
  stop(): Promise<void>
}

/**
 * Draws the code, then the number. Without an interactive terminal there is
 * nothing to scan, so the link is printed instead, once per code.
 */
export function showQrScreen(ui: CommandOutput, now: () => number): QrScreen {
  if (!ui.interactive) {
    return {
      show(state) {
        if (state.phase === 'code') {
          ui.info('Open this link on a phone that is signed in to Rawback:')
          ui.raw(state.url)
        } else {
          ui.success(`Scanned by ${state.scannedBy}`)
          ui.info(`Approve on your phone only if it shows the number ${state.matchCode}.`)
        }
      },
      stop: async () => {},
    }
  }

  let current: QrScreenState | undefined
  const live = ui.startLive((frame) =>
    current === undefined ? (
      <ActivityView label="Making a code…" frame={frame} />
    ) : (
      <QrScreenView
        state={current}
        frame={frame}
        columns={process.stdout.columns ?? 80}
        rows={process.stdout.rows ?? 24}
        now={now()}
      />
    ),
  )
  return {
    show(state) {
      current = state
      live.refresh()
    },
    async stop() {
      await live.stop()
      // The screen is wiped as it stops; who scanned stays in the scrollback.
      if (current?.phase === 'scanned') ui.success(`Scanned by ${current.scannedBy}`)
    },
  }
}

export function QrScreenView({
  state,
  frame,
  columns,
  rows,
  now,
}: {
  state: QrScreenState
  frame: number
  columns: number
  rows: number
  now: number
}) {
  if (state.phase === 'scanned') return <NumberView state={state} frame={frame} />

  const { cells, url } = state
  const height = cells.rows.length
  const beside = columns >= cells.columns + GAP + STEPS_WIDTH
  // Ink clears the whole terminal when a frame is as tall as it, so one row stays free.
  if (columns < cells.columns || rows <= height + (beside ? 0 : STACKED_ROWS)) {
    return (
      <Box flexDirection="column">
        <Text>
          <Text color="yellow">!</Text> This terminal is too small for the code ({cells.columns} ×{' '}
          {height}).
        </Text>
        <Text>{'  '}Make it larger, or open this link on your phone:</Text>
        <Text color={IRIS}>
          {'  '}
          {url}
        </Text>
        <ActivityView label="Waiting for your phone…" frame={frame} />
      </Box>
    )
  }

  const code = (
    <Box flexDirection="column" flexShrink={0} width={cells.columns}>
      {cells.rows.map((runs, row) => (
        <Text key={row} wrap="truncate-end">
          {runs.map((run, index) => (
            <Text key={index} color={run.color} backgroundColor={run.background}>
              {run.text}
            </Text>
          ))}
        </Text>
      ))}
    </Box>
  )
  const left = Math.max(0, Math.ceil((state.endsAt - now) / 1_000))
  const countdown = (
    <Text>
      <Text dimColor>New code in </Text>
      {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}
    </Text>
  )

  if (!beside) {
    return (
      <Box flexDirection="column">
        {code}
        <Box marginTop={1}>
          <Text bold>Scan to sign in to Rawback</Text>
        </Box>
        <Text>Open Rawback on your phone, go</Text>
        <Text>to Profile and tap Scan.</Text>
        {countdown}
      </Box>
    )
  }
  return (
    <Box columnGap={GAP}>
      {code}
      <Box flexDirection="column" justifyContent="space-between" paddingBottom={1}>
        <Box flexDirection="column">
          <Text bold>Scan to sign in to Rawback</Text>
          <Box flexDirection="column" marginY={1}>
            <Step number={1} text="Open Rawback on your phone" />
            <Step number={2} text="Go to Profile and tap Scan" />
            <Step number={3} text="Point it at this code" />
          </Box>
          <Text dimColor>Your phone's camera works too.</Text>
        </Box>
        <Box flexDirection="column">
          {countdown}
          <Text>
            <Text dimColor>Press</Text> Ctrl+C <Text dimColor>to cancel</Text>
          </Text>
        </Box>
      </Box>
    </Box>
  )
}

function Step({ number, text }: { number: number; text: string }) {
  return (
    <Text>
      <Text color={IRIS}>{number}</Text>
      {'  '}
      {text}
    </Text>
  )
}

function NumberView({
  state,
  frame,
}: {
  state: Extract<QrScreenState, { phase: 'scanned' }>
  frame: number
}) {
  return (
    <Box flexDirection="column">
      <Text>
        <Text color="green">✓</Text> Scanned by {state.scannedBy}
      </Text>
      <Box flexDirection="column" marginY={1} paddingLeft={2}>
        {bigNumber(state.matchCode).map((line, index) => (
          <Text key={index} bold>
            {line}
          </Text>
        ))}
      </Box>
      <Box flexDirection="column" marginBottom={1} paddingLeft={2}>
        <Text>Is this number {state.matchCode} on your phone? Then tap Approve there.</Text>
        <Text>If it's different, tap Decline.</Text>
      </Box>
      <ActivityView label="Waiting for your answer…" frame={frame} />
    </Box>
  )
}

/** Three by five dots a digit. */
const DIGITS: Record<string, readonly string[]> = {
  '0': ['###', '# #', '# #', '# #', '###'],
  '1': [' # ', '## ', ' # ', ' # ', '###'],
  '2': ['###', '  #', '###', '#  ', '###'],
  '3': ['###', '  #', '###', '  #', '###'],
  '4': ['# #', '# #', '###', '  #', '  #'],
  '5': ['###', '#  ', '###', '  #', '###'],
  '6': ['###', '#  ', '###', '# #', '###'],
  '7': ['###', '  #', '  #', '  #', '  #'],
  '8': ['###', '# #', '###', '# #', '###'],
  '9': ['###', '# #', '###', '  #', '###'],
}

/** The number in blocks, a dot two characters wide so that it comes out square. */
export function bigNumber(code: string): string[] {
  return [0, 1, 2, 3, 4].map((row) =>
    [...code]
      .map((digit) => DIGITS[digit]?.[row] ?? '   ')
      .join(' ')
      .replaceAll('#', '██')
      .replace(/ /g, '  ')
      .trimEnd(),
  )
}
