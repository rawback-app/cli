/**
 * Preloaded by test/startup.test.ts: any attempt to load `@rawback/sdk` fails
 * the process, so a command that runs to completion never loaded it.
 */
import { realpathSync } from 'node:fs'
import { dirname } from 'node:path'

import { plugin } from 'bun'

// Where the SDK actually resolves from, so a linked checkout (`../sdk`) is
// caught as well as an installed copy under node_modules.
const sdkRoot = dirname(dirname(realpathSync(Bun.resolveSync('@rawback/sdk', import.meta.dir))))
const escapedRoot = sdkRoot.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const sdkFiles = new RegExp(`[\\\\/]@rawback[\\\\/]sdk[\\\\/]|^${escapedRoot}[\\\\/]`)

plugin({
  name: 'forbid-sdk',
  setup(build) {
    build.onLoad({ filter: sdkFiles }, (args) => {
      throw new Error(`@rawback/sdk was loaded: ${args.path}`)
    })
  },
})
