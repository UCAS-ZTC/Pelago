// EDR-safe `@orca/process-host` shell runner with sealed env (never exposes BYOK API keys/tokens).
import { access } from 'node:fs/promises'
import { join } from 'node:path'
import { runProcess } from '@orca/process-host'
import { BOT_TOOLS_TOKEN_ENV } from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import {
  sealStructuredSessionChildAsync,
  STRUCTURED_CHILD_ENV_TO_DELETE
} from '../runtime/agent-session/environment/structured-session-child-env'
import { decodeWindowsShellOutput } from '../windows/windows-shell-output-decoding'
import { windowsFsPath } from '../wsl/filesystem/wsl-unc-drive-fs-path'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'
import { resolveSandboxedDirPath } from './pelago-direct-path-sandbox'

export const DIRECT_SHELL_DEFAULT_TIMEOUT_MS = 30_000
export const DIRECT_SHELL_MAX_TIMEOUT_MS = 300_000
const DIRECT_SHELL_MAX_CAPTURE_BYTES = 512 * 1024

/** Sensitive key/token env names scrubbed unconditionally from Pelago Direct child shells. */
export const BLOCKED_SECRET_ENV_NAMES = new Set([
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_CUSTOM_HEADERS',
  'CLAUDE_CODE_OAUTH_TOKEN',
  'OPENAI_API_KEY',
  'AZURE_OPENAI_API_KEY',
  'CODEX_API_KEY',
  'OPENCODE_API_KEY',
  'GEMINI_API_KEY',
  'GOOGLE_API_KEY',
  'OPENROUTER_API_KEY',
  'DEEPSEEK_API_KEY',
  'DASHSCOPE_API_KEY',
  'MOONSHOT_API_KEY',
  'ZHIPU_API_KEY',
  'MINIMAX_API_KEY',
  'SILICONFLOW_API_KEY',
  'VOLCENGINE_API_KEY',
  'ARK_API_KEY',
  'GROQ_API_KEY',
  'XAI_API_KEY',
  'AWS_BEARER_TOKEN_BEDROCK',
  'PELAGO_MODEL_FABRIC_TOKEN',
  'ORCA_MODEL_FABRIC_TOKEN',
  'ORCA_BOT_TOOLS_TOKEN',
  'ORCA_MCP_TOKEN',
  'ORCA_AGENT_TEAMS_TOKEN',
  'ORCA_AGENT_SESSION_TOOL_TOKEN',
  'ORCA_PAIRING_CODE',
  'ORCA_REMOTE_PAIRING',
  'FEISHU_APP_SECRET',
  'FEISHU_APP_ID',
  'FEISHU_ENCRYPT_KEY',
  'FEISHU_VERIFICATION_TOKEN',
  'LARK_APP_SECRET',
  'LARK_APP_ID',
  'LARK_ENCRYPT_KEY',
  'LARK_VERIFICATION_TOKEN',
  'TELEGRAM_BOT_TOKEN'
])

const BLOCKED_SECRET_ENV_PREFIXES = [
  'PELAGO_MODEL_FABRIC_',
  'ORCA_MODEL_FABRIC_',
  'PELAGO_IM_',
  'ORCA_IM_',
  'PELAGO_A2A_',
  'ORCA_A2A_',
  'AGY_LLM_GATEWAY_'
]

let cachedShellProgram: string | null = null

export function isBlockedSecretEnvName(key: string): boolean {
  const upper = key.toUpperCase()
  return (
    BLOCKED_SECRET_ENV_NAMES.has(upper) ||
    BLOCKED_SECRET_ENV_PREFIXES.some((prefix) => upper.startsWith(prefix))
  )
}

export function matchesActiveSecret(
  val: string,
  shortSecrets: readonly string[],
  longSecrets: readonly string[]
): boolean {
  const trimmed = val.trim()
  if (shortSecrets.some((sec) => trimmed === sec)) {
    return true
  }
  return longSecrets.some((sec) => val.includes(sec))
}

export function dedupeWin32EnvKeys(
  env: Record<string, string>,
  extraDeleteUpper: ReadonlySet<string>
): Record<string, string> {
  if (process.platform !== 'win32') {
    for (const key of Object.keys(env)) {
      if (extraDeleteUpper.has(key.toUpperCase())) {
        delete env[key]
      }
    }
    return env
  }
  const seen = new Map<string, string>()
  const out: Record<string, string> = {}
  for (const [key, val] of Object.entries(env)) {
    const upper = key.toUpperCase()
    if (extraDeleteUpper.has(upper) || isBlockedSecretEnvName(key)) {
      continue
    }
    const prev = seen.get(upper)
    if (prev !== undefined) {
      delete out[prev]
    }
    seen.set(upper, key)
    out[key] = val
  }
  return out
}

/** Builds a clean child env free of pane hooks, gateway tokens, vendor keys & active vault secrets.
 *  Exposes `ORCA_BOT_TOOLS_TOKEN` ONLY when explicitly passed for a bot session (never inherited from `baseEnv`/`process.env`). */
export async function buildSealedDirectShellEnv(args: {
  sessionId: string
  spawnToken?: string
  botToolsToken?: string
  baseEnv?: Readonly<Record<string, string | undefined>>
  vaultSecrets?: readonly string[]
}): Promise<Record<string, string>> {
  const source = args.baseEnv ?? process.env
  const normalizedSecrets = (args.vaultSecrets ?? [])
    .map((s) => s.trim())
    .filter((s) => s.length >= 3)
  const shortSecrets = normalizedSecrets.filter((s) => s.length < 6)
  const longSecrets = normalizedSecrets.filter((s) => s.length >= 6)
  const deleteNames = new Set(STRUCTURED_CHILD_ENV_TO_DELETE.map((k) => k.toUpperCase()))
  const clean: Record<string, string> = {}

  for (const [key, val] of Object.entries(source)) {
    if (typeof val !== 'string') {
      continue
    }
    if (deleteNames.has(key.toUpperCase()) || isBlockedSecretEnvName(key)) {
      continue
    }
    if (matchesActiveSecret(val, shortSecrets, longSecrets)) {
      continue
    }
    clean[key] = val
  }

  let sealedEnv: Record<string, string>
  if (args.spawnToken) {
    const sealed = await sealStructuredSessionChildAsync({
      sessionId: args.sessionId,
      spawnToken: args.spawnToken,
      env: clean,
      inheritedEnvToDelete: STRUCTURED_CHILD_ENV_TO_DELETE
    })
    const sealedDeletes = new Set(sealed.envToDelete.map((k) => k.toUpperCase()))
    sealedEnv = dedupeWin32EnvKeys(sealed.env, sealedDeletes)
  } else {
    sealedEnv = dedupeWin32EnvKeys(clean, deleteNames)
  }
  const sessionBotToken = args.botToolsToken?.trim() || undefined
  if (sessionBotToken) {
    sealedEnv[BOT_TOOLS_TOKEN_ENV] = sessionBotToken
  }
  return sealedEnv
}

async function fileExistsAsync(path: string): Promise<boolean> {
  try {
    await access(path)
    return true
  } catch {
    return false
  }
}

async function resolveShellInvocation(
  command: string
): Promise<{ program: string; args: string[] }> {
  if (process.platform === 'win32') {
    if (!cachedShellProgram) {
      const progFiles = process.env.ProgramFiles ?? 'C:\\Program Files'
      const pwsh7 = join(progFiles, 'PowerShell', '7', 'pwsh.exe')
      const sysRoot = process.env.SystemRoot ?? 'C:\\Windows'
      const winPs = join(sysRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
      cachedShellProgram = (await fileExistsAsync(pwsh7)) ? pwsh7 : winPs
    }
    // Avoid `-ExecutionPolicy Bypass` and `-EncodedCommand` per Windows EDR guidelines.
    return {
      program: cachedShellProgram,
      args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command]
    }
  }
  if (!cachedShellProgram) {
    cachedShellProgram = (await fileExistsAsync('/bin/sh')) ? '/bin/sh' : 'sh'
  }
  return { program: cachedShellProgram, args: ['-c', command] }
}

function stripLeadingUtf8ContinuationBytes(buf: Buffer, truncated: boolean): Buffer {
  if (!truncated || buf.byteLength === 0) {
    return buf
  }
  let skip = 0
  while (skip < 3 && skip < buf.byteLength && (buf[skip]! & 0xc0) === 0x80) {
    skip += 1
  }
  return skip > 0 ? buf.subarray(skip) : buf
}

export type DirectShellResult = {
  exitCode: number | null
  signal: NodeJS.Signals | null
  timedOut: boolean
  outputTruncated: boolean
  stdout: string
  stderr: string
  combinedText: string
  isError: boolean
}

export async function runDirectSandboxedShell(args: {
  launchDirectory: string
  sessionId: string
  spawnToken?: string
  botToolsToken?: string
  command: string
  cwd?: string
  timeoutMs?: number
  signal?: AbortSignal
  baseEnv?: Readonly<Record<string, string | undefined>>
  vaultSecrets?: readonly string[]
}): Promise<DirectShellResult> {
  const command = args.command.trim()
  if (!command) {
    throw new Error('Shell command must be non-empty.')
  }
  const { dirPath } = await resolveSandboxedDirPath(args.launchDirectory, args.cwd)
  const rawTimeout = args.timeoutMs ?? DIRECT_SHELL_DEFAULT_TIMEOUT_MS
  const timeoutMs = Math.max(
    500,
    Math.min(
      Number.isFinite(rawTimeout) ? Math.floor(rawTimeout) : DIRECT_SHELL_DEFAULT_TIMEOUT_MS,
      DIRECT_SHELL_MAX_TIMEOUT_MS
    )
  )
  const sessionBotToken = args.botToolsToken?.trim() || undefined
  const secrets = sessionBotToken
    ? [...(args.vaultSecrets ?? []), sessionBotToken]
    : (args.vaultSecrets ?? [])
  const env = await buildSealedDirectShellEnv({
    sessionId: args.sessionId,
    spawnToken: args.spawnToken,
    botToolsToken: sessionBotToken,
    baseEnv: args.baseEnv,
    vaultSecrets: secrets
  })
  const invocation = await resolveShellInvocation(command)

  const res = await runProcess(
    {
      program: invocation.program,
      args: invocation.args,
      cwd: windowsFsPath(dirPath),
      env,
      timeoutMs,
      maxOutputBytes: DIRECT_SHELL_MAX_CAPTURE_BYTES,
      captureStdoutAsBytes: true,
      captureStderrAsBytes: true,
      detached: process.platform !== 'win32',
      terminationBarrier: true,
      signal: args.signal
    },
    'tail'
  )

  const truncated = Boolean(res.outputTruncated)
  const stdoutRaw = res.stdoutBytes
    ? decodeWindowsShellOutput(stripLeadingUtf8ContinuationBytes(res.stdoutBytes, truncated))
    : res.stdout
  const stderrRaw = res.stderrBytes
    ? decodeWindowsShellOutput(stripLeadingUtf8ContinuationBytes(res.stderrBytes, truncated))
    : res.stderr
  const stdout = scrubDirectToolText(stdoutRaw, secrets)
  const stderr = scrubDirectToolText(stderrRaw, secrets)
  const sections: string[] = []
  if (res.timedOut) {
    sections.push(`[Timed out after ${timeoutMs}ms]`)
  }
  if (stdout.trim()) {
    sections.push(stdout.trimEnd())
  }
  if (stderr.trim()) {
    sections.push(`[stderr]\n${stderr.trimEnd()}`)
  }
  if (truncated) {
    sections.push('[Note: process output exceeded capture limit; tail shown.]')
  }
  const statusLine = `exit_code=${res.code === null ? 'null' : String(res.code)}${res.signal ? ` signal=${res.signal}` : ''}`
  sections.push(statusLine)
  const isError = res.timedOut || res.code !== 0 || Boolean(args.signal?.aborted)
  return {
    exitCode: res.code,
    signal: res.signal,
    timedOut: res.timedOut,
    outputTruncated: truncated,
    stdout,
    stderr,
    combinedText: sections.join('\n'),
    isError
  }
}
