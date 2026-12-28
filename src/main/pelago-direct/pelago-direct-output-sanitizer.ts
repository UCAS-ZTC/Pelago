// Double-layer secret scrubbing & byte-bounded payloads for Pelago Direct tool outputs & diffs.
import type { AgentJournalBoundedPayload } from '../../shared/agent-session/journal/agent-session-journal-types'
import { redactSecretLike } from '../../shared/crash-reporting/crash-report-redaction'
import { stripAnsiEscapeSequences } from '../../shared/terminal/protocol/escape/ansi-escape-sequences'
import {
  clampUtf8TextPrefix,
  clampUtf8TextTail,
  isUtf8ByteLengthWithinLimit
} from '../../shared/text/utf8-byte-limits'
import { redactSecretsFromText } from '../model-fabric/model-fabric-auth-headers'
import { digestPayload } from '../native-chat/agent-session-journal/item-lifecycle/journal-payload-bounds'
import { capToolOutputText } from '../native-chat/agent-session-journal/journal-tool-output-cap'

/** Running preview payload cap (16 KiB). */
export const DIRECT_PREVIEW_BYTES = 16 * 1024
/** Saved finished tool output / diff cap (64 KiB, matches `JOURNAL_TOOL_OUTPUT_CAP_BYTES`). */
export const DIRECT_JOURNAL_CAP_BYTES = 64 * 1024
/** Maximum UTF-8 bytes returned to the LLM inside a single `tool_result` message (24 KiB). */
export const DIRECT_LLM_RESULT_BYTES = 24 * 1024

function stripUnsafeControlChars(text: string): string {
  return text.replace(/\p{Cc}/gu, (ch) => (ch === '\n' || ch === '\t' || ch === '\r' ? ch : ' '))
}

const PEM_PRIVATE_KEY_RE =
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g
const CREDENTIALED_URI_RE =
  /\b(postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|rediss?|amqps?|mssql):\/\/([^\s:@/?#]+):([^\s@/?#]+)@/gi
const NPMRC_AUTH_TOKEN_RE = /(\b_authToken\s*=\s*)([^\s"'`]+)/gi

function redactHighRiskSecretShapes(text: string): string {
  return text
    .replace(PEM_PRIVATE_KEY_RE, '[REDACTED_PRIVATE_KEY]')
    .replace(CREDENTIALED_URI_RE, '$1://$2:[REDACTED]@')
    .replace(NPMRC_AUTH_TOKEN_RE, '$1[REDACTED]')
}

/**
 * Scrubs active vault secrets, URL query keys, Bearer/sk-/AIza tokens, PEM private keys,
 * credentialed DB URIs, `.npmrc` auth tokens, and high-signal secret shapes.
 * Intentionally avoids `redactString`, which blanks normal `UPPER_CASE=...` lines in `.env.example`/code.
 */
export function scrubDirectToolText(raw: string, vaultSecrets: readonly string[] = []): string {
  // Whole color codes go first: a leftover `[32m` is noise to the reader and can hide a secret it splits.
  const noCtrl = stripUnsafeControlChars(stripAnsiEscapeSequences(raw))
  // Scrub longest secrets first so a shorter substring secret cannot fragment a longer token.
  const ordered =
    vaultSecrets.length > 1
      ? vaultSecrets
          .map((s) => s.trim())
          .filter(Boolean)
          .toSorted((a, b) => b.length - a.length)
      : vaultSecrets
  const layer1 = redactSecretsFromText(noCtrl, ordered)
  return redactHighRiskSecretShapes(redactSecretLike(layer1))
}

/** Clamps UTF-8 text keeping both head & tail context when exceeding `limitBytes`. */
export function boundUtf8HeadTail(
  text: string,
  limitBytes: number
): { text: string; byteLength: number; truncated: boolean } {
  const byteLength = Buffer.byteLength(text, 'utf8')
  const limit = Number.isFinite(limitBytes) ? Math.max(0, Math.floor(limitBytes)) : 0
  if (limit === 0) {
    return { text: '', byteLength, truncated: byteLength > 0 }
  }
  if (isUtf8ByteLengthWithinLimit(text, limit)) {
    return { text, byteLength, truncated: false }
  }
  const marker = `\n… truncated (${byteLength} bytes total, showing head & tail) …\n`
  const markerBytes = Buffer.byteLength(marker, 'utf8')
  if (limit <= markerBytes) {
    return { text: clampUtf8TextPrefix(marker, limit), byteLength, truncated: true }
  }
  const budget = limit - markerBytes
  const half = Math.floor(budget / 2)
  const head = clampUtf8TextPrefix(text, half)
  const tail = clampUtf8TextTail(text, budget - half).text
  return { text: `${head}${marker}${tail}`, byteLength, truncated: true }
}

/** Produces a journal-ready scrubbed `AgentJournalBoundedPayload` (16 KiB preview / 64 KiB saved). */
export function buildDirectJournalPayload(
  raw: string,
  vaultSecrets: readonly string[] = [],
  options: { preview?: boolean } = {}
): AgentJournalBoundedPayload {
  const safe = scrubDirectToolText(raw, vaultSecrets)
  const byteLength = Buffer.byteLength(safe, 'utf8')
  const digest = digestPayload(safe)
  if (options.preview) {
    const bounded = boundUtf8HeadTail(safe, DIRECT_PREVIEW_BYTES)
    return { head: bounded.text, byteLength, digest, truncated: bounded.truncated }
  }
  const head = capToolOutputText(safe, byteLength)
  return {
    head,
    byteLength,
    digest,
    truncated: head !== safe
  }
}

/** Produces scrubbed text capped at `maxBytes` (default `24 KiB`) for returning to the upstream LLM. */
export function buildDirectLlmToolText(
  raw: string,
  vaultSecrets: readonly string[] = [],
  maxBytes = DIRECT_LLM_RESULT_BYTES
): string {
  const safe = scrubDirectToolText(raw, vaultSecrets)
  const cap = Number.isFinite(maxBytes) && maxBytes >= 512 ? Math.floor(maxBytes) : DIRECT_LLM_RESULT_BYTES
  return boundUtf8HeadTail(safe, cap).text
}
