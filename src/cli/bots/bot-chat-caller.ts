// Bot chat caller identity for bot-only CLI commands, supporting both env session ID and bot-cli transport auth.
import { existsSync, readFileSync } from 'node:fs'
import { ORCA_STRUCTURED_SESSION_ENV } from '../../shared/agent-launch/environment/structured-session-marker'
import {
  readInjectedAgentSessionId,
  readInjectedBotToken
} from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import { getRuntimeMetadataPath } from '../../shared/remote-runtime/bootstrap/runtime-bootstrap'
import { RUNTIME_SOURCE_PROFILE_PATH_ENV } from '../../shared/remote-runtime/host-catalog/runtime-source-env'
import { RuntimeClientError } from '../runtime/connection/types'

const BOT_CLI_TOKEN_PREFIX = 'orca_botcli_'

/** True when the CLI process is configured with a transport-bound bot-cli runtime profile. */
export function hasBotCliTransportAuth(
  env: Readonly<Record<string, string | undefined>> = process.env
): boolean {
  const profileDirs = [
    env.ORCA_USER_DATA_PATH?.trim(),
    env[RUNTIME_SOURCE_PROFILE_PATH_ENV]?.trim()
  ].filter((dir): dir is string => Boolean(dir))
  for (const dir of profileDirs) {
    if (/(?:^|[\\/])bot-cli-sessions(?:[\\/]|$)/i.test(dir)) {
      return true
    }
    try {
      const metaPath = getRuntimeMetadataPath(dir)
      if (!existsSync(metaPath)) {
        continue
      }
      const parsed: unknown = JSON.parse(readFileSync(metaPath, 'utf8'))
      if (
        typeof parsed === 'object' &&
        parsed !== null &&
        'authToken' in parsed &&
        typeof parsed.authToken === 'string' &&
        parsed.authToken.startsWith(BOT_CLI_TOKEN_PREFIX)
      ) {
        return true
      }
    } catch {
      // Unreadable metadata is ignored; the RPC server remains the authoritative fail-closed gate.
    }
  }
  return env[ORCA_STRUCTURED_SESSION_ENV]?.trim() === '1' && Boolean(readInjectedBotToken(env))
}

/**
 * Resolves caller identity for bot-chat-only CLI commands.
 * Allows RPC invocation when either `ORCA_AGENT_SESSION_ID` or transport-bound bot-cli auth
 * is present, while failing closed when neither is present.
 */
export function requireBotChatCaller(
  env: Readonly<Record<string, string | undefined>> = process.env
): { callerSessionId?: string } {
  const callerSessionId = readInjectedAgentSessionId(env)
  if (callerSessionId) {
    return { callerSessionId }
  }
  if (hasBotCliTransportAuth(env)) {
    return {}
  }
  throw new RuntimeClientError('invalid_argument', "Run this from a bot's chat.")
}

/** Resolves bot chat caller params plus optional bot run token (used by Google setup commands). */
export function requireBotChatCallerWithToken(
  env: Readonly<Record<string, string | undefined>> = process.env
): { callerSessionId?: string; botToken?: string } {
  const caller = requireBotChatCaller(env)
  const botToken = readInjectedBotToken(env)
  return { ...caller, ...(botToken ? { botToken } : {}) }
}
