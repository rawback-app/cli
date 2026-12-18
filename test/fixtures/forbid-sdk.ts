/**
 * Preloaded by test/startup.test.ts: any attempt to load `@rawback/sdk` fails
 * the process, so a command that runs to completion never loaded it.
 */
import { plugin } from 'bun'

plugin({
  name: 'forbid-sdk',
  setup(build) {
    build.onLoad({ filter: /[\\/]@rawback[\\/]sdk[\\/]/ }, (args) => {
      throw new Error(`@rawback/sdk was loaded: ${args.path}`)
    })
  },
})
