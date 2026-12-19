import { describe, expect, test } from 'bun:test'

import { renderCask } from '../scripts/publish-homebrew-cask.ts'

const checksums = `
aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa  rawback_Darwin_x86_64.tar.gz
bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb  rawback_Darwin_arm64.tar.gz
cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc  rawback_Linux_x86_64.tar.gz
dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd  rawback_Linux_arm64.tar.gz
`.trim()

describe('Homebrew cask', () => {
  test('pins each Unix archive checksum and keeps the install caveats', () => {
    const cask = renderCask('1.2.3', checksums)
    expect(cask).toContain('version "1.2.3"')
    expect(cask).toContain('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')
    expect(cask).toContain('rawback_Darwin_arm64.tar.gz')
    expect(cask).toContain('rawback_Linux_x86_64.tar.gz')
    expect(cask).toContain('binary "rawback"')
    expect(cask).toContain('rawback auth')
  })
})
