// One file that runs the move of the data folders from the command line, for rehearsals and for the tests
// that end the process in the middle:  node config/scripts/data-move/build-data-move-cli.mjs <out.mjs>
import { join, resolve } from 'node:path'
import { build } from 'esbuild'

const ROOT = resolve(import.meta.dirname, '../../..')

// The bundle is a module, and some of the shared code still asks for `require` and `__dirname`.
const BANNER = [
  "import { createRequire as __makeRequire } from 'node:module';",
  "import { dirname as __dirOf } from 'node:path';",
  "import { fileURLToPath as __toPath } from 'node:url';",
  'const require = __makeRequire(import.meta.url);',
  'const __filename = __toPath(import.meta.url);',
  'const __dirname = __dirOf(__filename);'
].join(' ')

export async function buildDataMoveCli(outfile, entry = 'data-move-cli.ts') {
  await build({
    entryPoints: [join(ROOT, 'src/main/data-move', entry)],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    conditions: ['orca-source'],
    external: ['electron', '*.node'],
    banner: { js: BANNER },
    logLevel: 'error'
  })
  return outfile
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const outfile = process.argv[2]
  if (!outfile) {
    console.error('Usage: node config/scripts/data-move/build-data-move-cli.mjs <out.mjs>')
    process.exit(2)
  }
  await buildDataMoveCli(resolve(outfile))
  console.log(resolve(outfile))
}
