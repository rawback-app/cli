import { describe, expect, test } from 'bun:test'

import { isJourneyKind, journeyJsonKey, kindLabel } from '../src/journey-names.ts'

describe('journey kinds on the wire', () => {
  test('reads album and journey as the same kind', () => {
    expect(isJourneyKind('album')).toBe(true)
    expect(isJourneyKind('journey')).toBe(true)
    for (const other of ['image', 'dream', 'albums', 'Album', '', null, undefined]) {
      expect(isJourneyKind(other)).toBe(false)
    }
  })

  test('labels either spelling as a journey', () => {
    expect(kindLabel('album')).toBe('journey')
    expect(kindLabel('journey')).toBe('journey')
    expect(kindLabel('image')).toBe('photo')
    expect(kindLabel('dream')).toBe('dream')
  })
})

describe('journey JSON keys', () => {
  test('are journey-named, and album-named only for the rawback album alias', () => {
    for (const key of ['journey', 'journeyId', 'journeys'] as const) {
      expect(journeyJsonKey({}, key)).toBe(key)
      expect(journeyJsonKey({ legacyJson: false }, key)).toBe(key)
    }
    expect(journeyJsonKey({ legacyJson: true }, 'journey')).toBe('album')
    expect(journeyJsonKey({ legacyJson: true }, 'journeyId')).toBe('albumId')
    expect(journeyJsonKey({ legacyJson: true }, 'journeys')).toBe('albums')
  })
})
