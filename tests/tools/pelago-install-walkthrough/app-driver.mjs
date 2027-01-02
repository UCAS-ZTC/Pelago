// Starts an installed Pelago and uses it as a person does: looks for words on the screen, clicks them, types.
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { createCdpSession } from '../../e2e/pelago/pelago-cdp-harness.mjs'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Attaches to a running app. `shotsDir` receives a numbered picture of every step. */
export async function attachToPelago({ port, shotsDir, timeoutMs = 60_000 }) {
  const page = await waitForPage(port, timeoutMs)
  const session = await createCdpSession(page.webSocketDebuggerUrl)
  mkdirSync(shotsDir, { recursive: true })
  let shots = 0

  const screenText = () => session.evaluate('document.body.innerText')
  const waitFor = async (what, check, waitMs = 30_000) => {
    const deadline = Date.now() + waitMs
    while (Date.now() < deadline) {
      const value = await check()
      if (value) {
        return value
      }
      await sleep(300)
    }
    await shot(`failed-${what}`)
    throw new Error(`Gave up waiting for ${what}. On screen:\n${(await screenText()).slice(0, 1500)}`)
  }
  const shot = async (name) => {
    const { data } = await session.send('Page.captureScreenshot', { format: 'jpeg', quality: 70 })
    shots += 1
    const file = `${String(shots).padStart(2, '0')}-${name.replaceAll(/[^\p{L}\p{N}-]+/gu, '_').slice(0, 60)}.jpg`
    writeFileSync(path.join(shotsDir, file), Buffer.from(data, 'base64'))
  }
  /** Only what a person could reach: visible and not behind a dialog. */
  const ON_TOP = `const onTop = (el) => {
        const box = el.getBoundingClientRect()
        if (!box.width || !box.height) return false
        const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
        return Boolean(hit && (el.contains(hit) || hit.contains(el)))
      }`
  /** The middle of the topmost control whose words, label or placeholder are exactly `words`. */
  const find = (words) =>
    session.evaluate(`(() => {
      const words = ${JSON.stringify(words)}
      ${ON_TOP}
      const named = [...document.querySelectorAll('button,a,[role],label,input,textarea,div,span')].filter(
        (el) => ((el.innerText || '').trim() === words || el.getAttribute('aria-label') === words) && onTop(el)
      )
      const control = named.find((el) => el.matches('button,a,[role=button],[role=tab],[role=radio]')) ?? named.at(-1)
      if (!control || control.disabled) return null
      const box = control.getBoundingClientRect()
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    })()`)

  return {
    errors: session.errors,
    evaluate: session.evaluate,
    screenText,
    shot,
    waitForText: (words, waitMs) =>
      waitFor(`"${words}"`, async () => (await screenText()).includes(words), waitMs),
    waitUntilGone: (words, waitMs) =>
      waitFor(`"${words}" to go`, async () => !(await screenText()).includes(words), waitMs),
    async click(words, waitMs) {
      await this.press(await waitFor(`the button "${words}"`, () => find(words), waitMs))
      await shot(words)
    },
    async press(spot) {
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
        const pressed = type !== 'mouseMoved'
        await session.send('Input.dispatchMouseEvent', {
          type,
          ...spot,
          button: pressed ? 'left' : 'none',
          clickCount: pressed ? 1 : 0
        })
      }
      await sleep(900)
    },
    async type(selector, text) {
      await waitFor(`the field ${selector}`, () =>
        session.evaluate(`(() => {
          ${ON_TOP}
          // On a small screen a person scrolls to the field first.
          const field = [...document.querySelectorAll(${JSON.stringify(selector)})].find((el) => {
            el.scrollIntoView({ block: 'center' })
            return onTop(el)
          })
          field?.focus()
          field?.select?.()
          return Boolean(field)
        })()`)
      )
      await session.send('Input.insertText', { text })
      await sleep(400)
      await waitFor(`the words in ${selector}`, () =>
        session.evaluate(
          `[...document.querySelectorAll(${JSON.stringify(selector)})].some((el) => el.value === ${JSON.stringify(text)})`
        )
      )
    },
    async call(method, params = {}) {
      const answer = await session.evaluate(
        `window.api.runtime.call({ method: ${JSON.stringify(method)}, params: ${JSON.stringify(params)} })`
      )
      if (!answer.ok) {
        throw new Error(`${method}: ${JSON.stringify(answer.error)}`)
      }
      return answer.result
    },
    close: () => session.close()
  }
}

/** Starts the installed app the way a shortcut does, with only a debugging port added. Not waited for. */
export function launchPelago({ exePath, port, logFile, appArguments = [], extraEnv = {} }) {
  const env = Object.fromEntries(
    // The test job's own settings must not change how the app starts.
    Object.entries(process.env).filter(([name]) => !/^(ORCA_|PELAGO_|ZTC_|ELECTRON_|NODE_OPTIONS)/.test(name))
  )
  const child = spawn(
    exePath,
    [`--remote-debugging-port=${port}`, '--enable-logging=file', `--log-file=${logFile}`, ...appArguments],
    { cwd: path.dirname(exePath), env: { ...env, ...extraEnv }, detached: true, stdio: 'ignore' }
  )
  child.unref()
  return child.pid
}

/** Starts the app and waits for its window. */
export async function startPelago({ port, shotsDir, ...start }) {
  const startedPid = launchPelago({ port, ...start })
  return appAt({ port, shotsDir, startedPid })
}

/** The running app behind `port`, with the way to quit it. */
export async function appAt({ port, shotsDir, startedPid = null, timeoutMs = 120_000 }) {
  const app = await attachToPelago({ port, shotsDir, timeoutMs })
  // An app that started itself anew is no longer the process that was started here.
  const pid = (await mainProcessId(port)) ?? startedPid
  return {
    ...app,
    pid,
    /** Quits as the menu does, so that everything is saved, and waits until the app is gone. */
    async quit() {
      const { webSocketDebuggerUrl } = await getJson(port, 'version')
      const browser = new WebSocket(webSocketDebuggerUrl)
      await new Promise((resolve, reject) => {
        browser.addEventListener('open', resolve, { once: true })
        browser.addEventListener('error', () => reject(new Error('no answer from the app')), { once: true })
      })
      browser.send(JSON.stringify({ id: 1, method: 'Browser.close' }))
      const deadline = Date.now() + 40_000
      while (isRunning(pid)) {
        if (Date.now() > deadline) {
          throw new Error('The app did not quit within 40 seconds.')
        }
        await sleep(500)
      }
    }
  }
}

async function mainProcessId(port) {
  const { webSocketDebuggerUrl } = await getJson(port, 'version')
  const browser = await createCdpSession(webSocketDebuggerUrl, { enable: [] })
  try {
    const { processInfo } = await browser.send('SystemInfo.getProcessInfo')
    return processInfo.find((entry) => entry.type === 'browser')?.id ?? null
  } catch {
    return null
  } finally {
    browser.close()
  }
}

export function isRunning(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function getJson(port, name) {
  return (await fetch(`http://127.0.0.1:${port}/json/${name}`)).json()
}

// A helper process that outlives the app can keep the old port, so every start needs its own.
async function waitForPage(port, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const pages = await getJson(port, 'list').catch(() => [])
    const page = pages.find((entry) => entry.type === 'page' && !entry.url.startsWith('devtools'))
    if (page) {
      return page
    }
    await sleep(500)
  }
  throw new Error(`The app showed no window within ${timeoutMs / 1000} seconds.`)
}
