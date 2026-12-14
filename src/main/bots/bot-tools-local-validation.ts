// Pure local MCP server configuration validation (zero subprocess spawning, zero outbound network calls).
import {
  BOT_TOOL_ENV_NAME_PATTERN,
  BOT_TOOL_HEADER_NAME_PATTERN,
  type BotToolProblem,
  type BotToolServer
} from '../../shared/bot-tools'
import {
  hasPathQualifier,
  isLocalMcpCommandRunnable,
  isWindowsUncOrDevicePath,
  mergeServerPathEnv,
  pathApi,
  type LocalMcpValidationOptions
} from './bot-tools-local-command-probe'

export { isLocalMcpCommandRunnable, type LocalMcpValidationOptions }

const RUNNERS_REQUIRING_ARGS = new Set([
  'npx',
  'uvx',
  'pnpx',
  'bunx',
  'node',
  'python',
  'python3',
  'deno',
  'tsx'
])

function runnerBasename(command: string, platform: NodeJS.Platform): string {
  const base = pathApi(platform).basename(command).toLowerCase()
  return base.replace(/\.(?:exe|cmd|bat|com)$/i, '')
}

function hasRawUrlCredentials(rawUrl: string): boolean {
  const authority = /^https?:\/\/[/\\]*([^/?#\\]*)/i.exec(rawUrl)?.[1]
  if (authority === undefined) {
    return false
  }
  const at = authority.lastIndexOf('@')
  if (at === -1) {
    return false
  }
  const userinfo = authority.slice(0, at)
  return userinfo !== '' && userinfo !== ':'
}

function validateHttpMcpServer(
  server: Extract<BotToolServer, { url: string }>
): BotToolProblem | null {
  const rawUrl = typeof server.url === 'string' ? server.url.trim() : ''
  if (!rawUrl || /[\r\n\0]/.test(rawUrl)) {
    return { kind: 'failed', detail: 'Invalid MCP server URL.' }
  }
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    return { kind: 'failed', detail: 'Invalid MCP server URL.' }
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { kind: 'failed', detail: 'MCP server URL must use http:// or https://.' }
  }
  if (!parsed.hostname) {
    return { kind: 'failed', detail: 'MCP server URL is missing a hostname.' }
  }
  if (parsed.username || parsed.password || hasRawUrlCredentials(rawUrl)) {
    return { kind: 'failed', detail: 'MCP server URL must not embed credentials.' }
  }
  if (server.headers) {
    for (const [key, value] of Object.entries(server.headers)) {
      if (
        !BOT_TOOL_HEADER_NAME_PATTERN.test(key) ||
        typeof value !== 'string' ||
        /[\r\n\0]/.test(value)
      ) {
        return { kind: 'failed', detail: 'Invalid HTTP header configuration.' }
      }
    }
  }
  return null
}

async function validateStdioMcpServer(
  server: Extract<BotToolServer, { command: string }>,
  options: LocalMcpValidationOptions
): Promise<BotToolProblem | null> {
  const { platform = process.platform, env = process.env } = options
  const command = typeof server.command === 'string' ? server.command : ''
  if (!command || command.trim() !== command || /[\r\n\0]/.test(command)) {
    return { kind: 'failed', detail: 'MCP server command is missing or invalid.' }
  }
  if (platform === 'win32' && isWindowsUncOrDevicePath(command)) {
    return {
      kind: 'failed',
      detail: 'UNC or Windows device paths are not allowed for MCP commands.'
    }
  }
  if (
    !Array.isArray(server.args) ||
    server.args.some((arg) => typeof arg !== 'string' || arg.includes('\0'))
  ) {
    return { kind: 'failed', detail: 'MCP server command arguments are invalid.' }
  }
  if (server.env) {
    for (const [key, value] of Object.entries(server.env)) {
      if (
        !BOT_TOOL_ENV_NAME_PATTERN.test(key) ||
        typeof value !== 'string' ||
        value.includes('\0')
      ) {
        return { kind: 'failed', detail: 'Invalid environment variable configuration.' }
      }
    }
  }
  const mergedEnv = mergeServerPathEnv(env, server.env, platform)
  const runnable = await isLocalMcpCommandRunnable(command, { ...options, env: mergedEnv })
  if (!runnable) {
    const qualified = hasPathQualifier(command, platform)
    return {
      kind: 'failed',
      detail: qualified
        ? `Command not found or not executable: ${command}`
        : `Command not found on PATH: ${command}`
    }
  }
  const nonEmptyArgs = server.args.filter((arg) => arg.trim().length > 0)
  if (RUNNERS_REQUIRING_ARGS.has(runnerBasename(command, platform)) && nonEmptyArgs.length === 0) {
    return {
      kind: 'failed',
      detail: `Command "${command}" is missing required MCP server arguments.`
    }
  }
  return null
}

/** Validates one MCP server locally without spawning commands or issuing network requests. */
export async function validateLocalMcpServer(
  server: BotToolServer,
  options: LocalMcpValidationOptions = {}
): Promise<BotToolProblem | null> {
  options.signal?.throwIfAborted()
  if ('url' in server) {
    return validateHttpMcpServer(server)
  }
  return validateStdioMcpServer(server, options)
}

/** Validates all given MCP servers locally and returns a map of server name -> problem. */
export async function validateLocalMcpServers(
  servers: readonly BotToolServer[],
  options: LocalMcpValidationOptions = {}
): Promise<Map<string, BotToolProblem>> {
  const problems = new Map<string, BotToolProblem>()
  for (const server of servers) {
    const problem = await validateLocalMcpServer(server, options)
    if (problem) {
      problems.set(server.name, problem)
    }
  }
  return problems
}
