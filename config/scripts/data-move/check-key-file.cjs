// Open proof for the move of the data folders, for a Windows machine: does Electron read a copied
// `Local State` when the profile folder is set this early? No window is opened.
//   node_modules\.bin\electron config\scripts\data-move\check-key-file.cjs
// Prints "opened" when a value sealed under the first profile opens under the copy. Exit code 0 then.
const { spawnSync } = require('node:child_process')
const {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { app, safeStorage } = require('electron')

const [step, folder] = process.argv.slice(2).filter((arg) => !arg.startsWith('--'))
const VALUE = ['a', 'made', 'up', 'value'].join('-')

function startWith(path) {
  mkdirSync(path, { recursive: true })
  // The same two calls, at the same moment, as in data-move-start.ts.
  app.setPath('userData', path)
  app.setPath('sessionData', path)
}

function run(next, root) {
  const result = spawnSync(process.execPath, [__filename, next, root], { stdio: 'inherit' })
  return result.status ?? 1
}

if (step === 'seal') {
  startWith(join(folder, 'old'))
  app.whenReady().then(() => {
    writeFileSync(join(folder, 'sealed'), safeStorage.encryptString(VALUE))
    app.quit()
  })
} else if (step === 'open') {
  const copy = join(folder, 'copy')
  mkdirSync(copy, { recursive: true })
  copyFileSync(join(folder, 'old', 'Local State'), join(copy, 'Local State'))
  startWith(copy)
  app.whenReady().then(() => {
    let opened = false
    try {
      opened = safeStorage.decryptString(readFileSync(join(folder, 'sealed'))) === VALUE
    } catch (error) {
      console.error(String(error))
    }
    console.log(opened ? 'opened' : 'NOT opened')
    app.exit(opened ? 0 : 1)
  })
} else {
  const root = mkdtempSync(join(tmpdir(), 'pelago-key-file-'))
  const sealed = run('seal', root)
  const hasKeyFile = existsSync(join(root, 'old', 'Local State'))
  if (!hasKeyFile) {
    console.error('The first start wrote no "Local State"; nothing is proved.')
  }
  const code = sealed === 0 && hasKeyFile ? run('open', root) : 1
  rmSync(root, { recursive: true, force: true })
  app.exit(code)
}
