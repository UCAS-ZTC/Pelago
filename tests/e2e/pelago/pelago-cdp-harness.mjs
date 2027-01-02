// Shared isolated sandbox, Electron CDP launcher, WebSocket client, and Fake Upstream helper for Pelago E2E suites.
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'

function removeDirBestEffort(targetDir) {
  try {
    rmSync(targetDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 })
  } catch {
    // Best-effort cleanup if a detached Chromium helper still holds a transient lock on exit.
  }
}

function terminateProcessTree(child) {
  if (!child || typeof child.pid !== 'number') {
    return
  }
  if (process.platform === 'win32') {
    const taskkillPath = path.join(
      process.env.SystemRoot || 'C:\\Windows',
      'System32',
      'taskkill.exe'
    )
    try {
      execFileSync(taskkillPath, ['/PID', String(child.pid), '/T', '/F'], {
        stdio: 'ignore',
        timeout: 10_000,
        windowsHide: true
      })
      return
    } catch {
      // Process may have already exited; fall through to direct kill.
    }
  }
  try {
    if (!child.killed) {
      child.kill('SIGTERM')
    }
  } catch {
    // Ignore already exited child.
  }
}

export function buildIsolatedSandboxEnv(sandboxRoot, locale = 'zh', baseEnv = process.env) {
  const userDataDir = path.join(sandboxRoot, 'userData')
  const fakeHomeDir = path.join(sandboxRoot, 'home')
  const appDataDir = path.join(sandboxRoot, 'appData')
  const localAppDataDir = path.join(sandboxRoot, 'localAppData')
  const { ELECTRON_RUN_AS_NODE: _drop, ...cleanEnv } = baseEnv
  void _drop
  return {
    dirs: { sandboxRoot, userDataDir, fakeHomeDir, appDataDir, localAppDataDir },
    env: {
      ...cleanEnv,
      HOME: fakeHomeDir,
      USERPROFILE: fakeHomeDir,
      APPDATA: appDataDir,
      LOCALAPPDATA: localAppDataDir,
      ORCA_USER_DATA_PATH: userDataDir,
      ORCA_BACKGROUND_LAUNCH: '1',
      LANG: locale
    }
  }
}

export function createPelagoSandbox({
  prefix = 'pelago-e2e-sandbox-',
  locale = 'zh',
  completedOnboarding = false,
  seedData = null
} = {}) {
  const sandboxRoot = mkdtempSync(path.join(os.tmpdir(), prefix))
  const { dirs, env } = buildIsolatedSandboxEnv(sandboxRoot, locale)
  for (const dir of [
    dirs.userDataDir,
    dirs.fakeHomeDir,
    dirs.appDataDir,
    dirs.localAppDataDir
  ]) {
    mkdirSync(dir, { recursive: true })
  }
  const dataFile = path.join(dirs.userDataDir, 'orca-data.json')
  const payload =
    seedData ??
    (completedOnboarding
      ? {
          settings: {
            uiLanguage: locale,
            pelagoEnabledExternalAgents: [],
            pelagoCloudCompatEnabled: false
          },
          onboarding: {
            flowVersion: 5,
            closedAt: 1,
            outcome: 'completed',
            lastCompletedStep: 4
          }
        }
      : null)
  if (payload) {
    writeFileSync(dataFile, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
  }
  return {
    ...dirs,
    dataFile,
    env,
    cleanup: () => removeDirBestEffort(sandboxRoot)
  }
}

export function resolveElectronBinary(repoRoot, exePath = null) {
  if (exePath) {
    return path.resolve(exePath)
  }
  return path.join(
    repoRoot,
    'node_modules',
    'electron',
    'dist',
    process.platform === 'win32' ? 'electron.exe' : 'electron'
  )
}

function httpGetJson(url) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, (res) => {
      const chunks = []
      res.on('data', (chunk) => chunks.push(chunk))
      res.on('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
        } catch (err) {
          reject(err)
        }
      })
    })
    req.on('error', reject)
    req.end()
  })
}

async function waitForCdpTarget(port, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs
  let lastErr = null
  while (Date.now() < deadline) {
    try {
      const version = await httpGetJson(`http://127.0.0.1:${port}/json/version`)
      const targets = await httpGetJson(`http://127.0.0.1:${port}/json/list`)
      const page = Array.isArray(targets)
        ? targets.find(
            (t) =>
              t?.type === 'page' &&
              typeof t?.webSocketDebuggerUrl === 'string' &&
              !String(t?.url ?? '').startsWith('devtools://')
          )
        : null
      if (page) {
        return { version, page }
      }
    } catch (err) {
      lastErr = err
    }
    await new Promise((resolve) => setTimeout(resolve, 350))
  }
  throw new Error(
    `Timed out waiting for Pelago Electron CDP page target on 127.0.0.1:${port}${lastErr ? `: ${lastErr.message}` : ''}`
  )
}

export async function launchPelagoWithCdp({
  repoRoot = process.cwd(),
  port = 9222,
  locale = 'zh',
  completedOnboarding = true,
  seedData = null,
  exePath = null,
  timeoutMs = 45_000
} = {}) {
  const electronBin = resolveElectronBinary(repoRoot, exePath)
  if (!existsSync(electronBin)) {
    throw new Error(`Electron binary not found at: ${electronBin}`)
  }
  if (!exePath && !existsSync(path.join(repoRoot, 'out', 'main', 'index.js'))) {
    throw new Error('Built out/main/index.js not found; run pnpm run build:electron-vite first.')
  }
  const sandbox = createPelagoSandbox({ locale, completedOnboarding, seedData })
  const args = [`--remote-debugging-port=${port}`, `--user-data-dir=${sandbox.userDataDir}`]
  const windows = process.platform === 'win32'
  const logFile = windows ? path.join(sandbox.sandboxRoot, `electron-${process.pid}.log`) : null
  if (logFile) {
    args.push('--enable-logging=file', `--log-file=${logFile}`)
  }
  if (!exePath) {
    args.push(repoRoot)
  }
  const child = spawn(electronBin, args, {
    cwd: repoRoot,
    env: sandbox.env,
    windowsHide: windows,
    detached: windows,
    stdio: windows ? 'ignore' : ['ignore', 'ignore', 'pipe']
  })
  const close = async ({ keepSandbox = false } = {}) => {
    terminateProcessTree(child)
    await new Promise((resolve) => setTimeout(resolve, 350))
    if (!keepSandbox) {
      sandbox.cleanup()
    }
  }
  try {
    const { version, page } = await waitForCdpTarget(port, timeoutMs)
    return {
      cdpUrl: `http://127.0.0.1:${port}`,
      version,
      page,
      sandbox,
      pid: child.pid,
      logFile,
      close
    }
  } catch (err) {
    await close()
    throw err
  }
}

/** `enable`: a browser's own address knows no pages, so it is asked with an empty list. */
export async function createCdpSession(wsUrl, { enable = ['Runtime', 'Page'] } = {}) {
  const ws = new WebSocket(wsUrl)
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', () => resolve(undefined), { once: true })
    ws.addEventListener('error', (ev) => reject(new Error(`CDP WebSocket error: ${String(ev.type)}`)), {
      once: true
    })
  })
  let nextId = 1
  let closed = false
  const pending = new Map()
  const errors = []
  const rejectAllPending = (reason) => {
    closed = true
    const err = reason instanceof Error ? reason : new Error(String(reason))
    for (const { reject } of pending.values()) {
      reject(err)
    }
    pending.clear()
  }
  ws.addEventListener('close', (event) => {
    rejectAllPending(`CDP WebSocket closed (code=${event.code ?? 'unknown'})`)
  })
  ws.addEventListener('error', (event) => {
    rejectAllPending(`CDP WebSocket error (${String(event.type ?? 'error')})`)
  })
  ws.addEventListener('message', (event) => {
    const msg = JSON.parse(String(event.data))
    if (typeof msg.id === 'number' && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id)
      pending.delete(msg.id)
      if (msg.error) {
        reject(new Error(`CDP ${msg.error.code}: ${msg.error.message}`))
      } else {
        resolve(msg.result)
      }
      return
    }
    if (msg.method === 'Runtime.exceptionThrown') {
      const details = msg.params?.exceptionDetails
      errors.push(
        [details?.text ?? 'Uncaught renderer exception', details?.exception?.description]
          .filter(Boolean)
          .join(' ')
      )
    }
  })
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      if (closed || ws.readyState !== WebSocket.OPEN) {
        reject(new Error(`Cannot send CDP method "${method}": WebSocket is not open`))
        return
      }
      const id = nextId++
      pending.set(id, { resolve, reject })
      try {
        ws.send(JSON.stringify({ id, method, params }))
      } catch (err) {
        pending.delete(id)
        reject(err instanceof Error ? err : new Error(String(err)))
      }
    })
  for (const domain of enable) {
    await send(`${domain}.enable`)
  }
  return {
    send,
    errors,
    async evaluate(expression) {
      const res = await send('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true
      })
      if (res?.exceptionDetails) {
        throw new Error(`CDP evaluate failed: ${res.exceptionDetails.text ?? 'exception'}`)
      }
      return res?.result?.value
    },
    close: () => {
      rejectAllPending('CDP session closed by caller')
      try {
        ws.close()
      } catch {
        // Ignore already closed socket.
      }
    }
  }
}

export async function startFakeUpstreamServer(_repoRoot = process.cwd(), port = 0) {
  const mod = await import('./pelago-fake-upstream-server.mjs')
  const { server, state } = mod.createPelagoFakeUpstreamServer()
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => resolve(undefined))
  })
  const addr = server.address()
  const boundPort = typeof addr === 'object' && addr ? addr.port : port
  return {
    baseUrl: `http://127.0.0.1:${boundPort}`,
    port: boundPort,
    state,
    close: () => new Promise((resolve) => server.close(() => resolve(undefined)))
  }
}
