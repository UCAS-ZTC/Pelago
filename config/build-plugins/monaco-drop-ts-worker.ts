import type { Plugin } from 'vite'

const MONACO_TS_CONTRIB_DIR =
  /[\\/]node_modules[\\/]monaco-editor[\\/]esm[\\/]vs[\\/]language[\\/]typescript[\\/]/
const TS_MODE_IMPORT = /^\.\/tsMode(?:\.js)?$/
const STUB_ID = '\0pelago-monaco-ts-mode-stub'

// Diagnostics are disabled in monaco-setup.ts; stubbing tsMode keeps Monarch TS/JS highlighting while dropping the 6.59 MiB ts.worker bundle.
const MONACO_TS_MODE_STUB = [
  'export function setupTypeScript() {}',
  'export function setupJavaScript() {}',
  'export function getTypeScriptWorker() { return Promise.reject(new Error("TypeScript worker is omitted in slim build")) }',
  'export function getJavaScriptWorker() { return Promise.reject(new Error("JavaScript worker is omitted in slim build")) }'
].join('\n')

const MONACO_TS_MODE_ABS =
  /[\\/]node_modules[\\/]monaco-editor[\\/]esm[\\/]vs[\\/]language[\\/]typescript[\\/]tsMode\.js$/

export function createMonacoDropTsWorkerPlugin(): Plugin {
  return {
    name: 'pelago-monaco-drop-ts-worker',
    enforce: 'pre',
    config() {
      return {
        optimizeDeps: {
          rolldownOptions: {
            plugins: [
              {
                name: 'pelago-monaco-drop-ts-worker-dep',
                resolveId(source, importer) {
                  if (
                    (importer &&
                      MONACO_TS_CONTRIB_DIR.test(importer) &&
                      TS_MODE_IMPORT.test(source)) ||
                    MONACO_TS_MODE_ABS.test(source)
                  ) {
                    return STUB_ID
                  }
                  return null
                },
                load(id) {
                  return id === STUB_ID ? MONACO_TS_MODE_STUB : null
                }
              }
            ]
          }
        }
      }
    },
    resolveId(source, importer) {
      if (
        (importer && MONACO_TS_CONTRIB_DIR.test(importer) && TS_MODE_IMPORT.test(source)) ||
        MONACO_TS_MODE_ABS.test(source)
      ) {
        return STUB_ID
      }
      return null
    },
    load(id) {
      return id === STUB_ID ? MONACO_TS_MODE_STUB : null
    }
  }
}
