// Bounded server-side verification check extractor reading hydrated shell tool-call outputs from worker journals.
import type { PelagoCodeDeliveryCheck } from '../../../shared/ztc-bots/pelago-code-delivery-contract'
import { MAX_CODE_DELIVERY_CHECKS } from '../../../shared/ztc-bots/pelago-code-delivery-contract'
import { journalSqlReads } from '../../native-chat/agent-session-journal/journal-sql-reads'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'

const SHELL_TOOL_NAMES = new Set(['run_shell', 'Bash', 'bash', 'exec_command', 'shell'])
const FINAL_EXIT_CODE_RE = /(?:^|\n)exit_code=(-?\d+|null)(?:\s+signal=\S+)?\s*$/
const TIMED_OUT_RE = /(?:^|\n)\[Timed out after \d+ms\]/
const INTERNAL_ORCA_CMD_RE = /^(?:orca|orca-dev|pelago)\s+(?:bot|orchestration|repo|worktree)\b/i
const ROUTINE_GIT_CMD_RE =
  /^git\s+(?:status|diff|log|show|branch|rev-parse|add|commit|fetch|remote)\b/i

function extractBoundedOutputText(output: unknown): string {
  if (typeof output === 'string') {
    return output
  }
  if (output && typeof output === 'object' && 'head' in output && typeof output.head === 'string') {
    return output.head
  }
  return ''
}

/** Reads the last verification shell commands & hydrated exit codes from a worker's structured journal. */
export async function readJournalRunShellChecks(
  sessionId: string | null | undefined,
  vaultSecrets: readonly string[]
): Promise<PelagoCodeDeliveryCheck[]> {
  if (!sessionId) {
    return []
  }
  const host = getStructuredAgentSessionHost()
  if (!host) {
    return []
  }
  const reads = journalSqlReads(host.deps.journalDatabase.readers, sessionId)
  const candidates: {
    itemId: string
    command: string
    state: 'completed' | 'failed'
    previewText: string
  }[] = []
  try {
    await reads.visitItems(
      { kinds: ['tool-call'], outputs: 'preview' },
      (itemId, _sequence, item) => {
        if (item.kind !== 'tool-call' || !SHELL_TOOL_NAMES.has(item.name)) {
          return
        }
        if (item.state !== 'completed' && item.state !== 'failed') {
          return
        }
        let rawCommand = ''
        if (typeof item.input === 'string') {
          rawCommand = item.input
        } else if (item.input && typeof item.input === 'object' && !Array.isArray(item.input)) {
          const rec = item.input as Record<string, unknown>
          rawCommand =
            typeof rec.command === 'string'
              ? rec.command
              : typeof rec.cmd === 'string'
                ? rec.cmd
                : ''
        }
        const cleanedCommand = scrubDirectToolText(rawCommand, vaultSecrets)
          .replace(/\s+/g, ' ')
          .trim()
        if (
          !cleanedCommand ||
          INTERNAL_ORCA_CMD_RE.test(cleanedCommand) ||
          ROUTINE_GIT_CMD_RE.test(cleanedCommand)
        ) {
          return
        }
        candidates.push({
          itemId,
          command: cleanedCommand.slice(0, 200),
          state: item.state,
          previewText: extractBoundedOutputText(item.output)
        })
      }
    )
    const checks: PelagoCodeDeliveryCheck[] = []
    for (const candidate of candidates.slice(-MAX_CODE_DELIVERY_CHECKS)) {
      const fullBody = await reads.itemBody(candidate.itemId).catch(() => null)
      const outputText =
        fullBody?.kind === 'tool-call' && fullBody.output !== undefined
          ? extractBoundedOutputText(fullBody.output)
          : candidate.previewText
      const exitMatch = FINAL_EXIT_CODE_RE.exec(outputText.trimEnd())
      let exitCode: number | null
      if (exitMatch) {
        const parsed = exitMatch[1] === 'null' ? null : Number.parseInt(exitMatch[1]!, 10)
        exitCode =
          parsed !== null && Number.isInteger(parsed)
            ? candidate.state === 'failed' && parsed === 0
              ? 1
              : parsed
            : null
      } else {
        exitCode = candidate.state === 'completed' ? 0 : 1
      }
      checks.push({
        command: candidate.command,
        exitCode,
        ...(TIMED_OUT_RE.test(outputText) ? { timedOut: true } : {})
      })
    }
    return checks
  } catch {
    return []
  }
}
