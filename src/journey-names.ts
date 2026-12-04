/**
 * A journey used to be called an album, and two things outside this CLI's
 * control still say so. Both are handled here.
 */

/**
 * The API still reports a journey as `album` wherever a kind is a value on the
 * wire (a share's `shareType` and `resourceType`, a comment or reaction
 * target, a notification's `targetType`), because installed apps switch on it.
 * It accepts `journey` as well, and may start answering it. Read the two as
 * one kind.
 */
export function isJourneyKind(value: string | null | undefined): boolean {
  return value === 'journey' || value === 'album'
}

/** How a kind reads to a person: a journey whichever way the API spelled it. */
export function kindLabel(value: string): string {
  if (isJourneyKind(value)) return 'journey'
  return value === 'image' ? 'photo' : value
}

/**
 * `rawback album …` is a hidden alias of `rawback journey …`. Scripts written
 * against it read album-named `--json` keys, so the alias keeps them.
 */
export interface LegacyJsonOption {
  /** Set by the `rawback album` alias: keep the album-named JSON keys. */
  legacyJson?: boolean
}

const LEGACY_JSON_KEYS = {
  journey: 'album',
  journeyId: 'albumId',
  journeys: 'albums',
} as const

/** The JSON key for a journey-named field: itself, or its old name under the alias. */
export function journeyJsonKey(
  options: LegacyJsonOption,
  key: keyof typeof LEGACY_JSON_KEYS,
): string {
  return options.legacyJson ? LEGACY_JSON_KEYS[key] : key
}
