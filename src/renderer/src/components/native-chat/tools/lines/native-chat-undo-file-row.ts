// Formats employee file-undo tool calls (Pelago Direct `undo_file_change` and CLI `pelago bot doc undo`)
// into a concise localized chat row such as "已恢复《X》到 14:05 的样子".
import type { Translate } from '@/i18n/use-translate'
import type {
  NativeChatToolCallBlock,
  NativeChatToolResultBlock
} from '../../../../../../shared/native-chat/native-chat-types'
import { nativeChatFullCommand } from '../../../../../../shared/native-chat/tools/native-chat-tool-input-text'

export type UndoFileChatRowView = {
  text: string
  filePath: string | null
}

const CLI_UNDO_RE = /(?:^|[\s"'`])(?:pelago|orca|orca-dev)(?:\.cmd|\.exe)?\s+bot\s+doc\s+undo\b/i
const CLI_FILE_FLAG_RE = /--file(?:=|\s+)(?:"([^"]+)"|'([^']+)'|(\S+))/
const CLI_LIST_FLAG_RE = /(?:^|\s)--list(?:\s|$)/
const RESTORED_OUTPUT_RE = /^Restored\s+(.+?)\s+to its\s+(\d{2}:\d{2})\s+version\b/m
const REMOVED_OUTPUT_RE = /^Removed newly created\s+(.+?)\s+\(undid\b/m
const LISTED_OUTPUT_RE = /^Undoable changes for\s+(.+?)(?:\s+\(|:)/m

function baseNameOf(rawPath: string | null | undefined): string {
  if (!rawPath) {
    return ''
  }
  const normalized = rawPath.trim().replaceAll('\\', '/').replace(/\/+$/, '')
  return normalized.split('/').at(-1) || normalized
}

function parseInputObject(input: unknown): Record<string, unknown> | null {
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    return input as Record<string, unknown>
  }
  if (typeof input === 'string' && input.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(input) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>
      }
    } catch {
      return null
    }
  }
  return null
}

function extractResultText(result?: NativeChatToolResultBlock): string {
  const raw = typeof result?.output === 'string' ? result.output.trim() : ''
  if (!raw) {
    return ''
  }
  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>
      const nested = parsed.result as Record<string, unknown> | undefined
      if (typeof nested?.text === 'string') {
        return nested.text.trim()
      }
      if (typeof parsed.text === 'string') {
        return parsed.text.trim()
      }
    } catch {
      return raw
    }
  }
  return raw
}

function detectUndoCall(
  call: NativeChatToolCallBlock
): { filePath: string | null; isList: boolean } | null {
  const lowerName = call.name.trim().toLowerCase()
  const inputObj = parseInputObject(call.input)
  if (lowerName === 'undo_file_change') {
    const filePath = typeof inputObj?.path === 'string' ? inputObj.path.trim() : null
    return { filePath: filePath || null, isList: inputObj?.list === true }
  }
  const command =
    nativeChatFullCommand(call.input) ??
    (typeof inputObj?.command === 'string'
      ? inputObj.command
      : typeof inputObj?.CommandLine === 'string'
        ? inputObj.CommandLine
        : null)
  if (!command || !CLI_UNDO_RE.test(command)) {
    return null
  }
  const fileMatch = CLI_FILE_FLAG_RE.exec(command)
  const filePath = (fileMatch?.[1] ?? fileMatch?.[2] ?? fileMatch?.[3] ?? '').trim() || null
  return { filePath, isList: CLI_LIST_FLAG_RE.test(command) }
}

/** Returns the localized chat row text for an undo call, or null if `call` is not a file undo. */
export function formatUndoFileChatRow(
  call: NativeChatToolCallBlock,
  result: NativeChatToolResultBlock | undefined,
  t: Translate
): UndoFileChatRowView | null {
  const detected = detectUndoCall(call)
  if (!detected) {
    return null
  }
  const output = extractResultText(result)
  const restoredMatch = RESTORED_OUTPUT_RE.exec(output)
  const removedMatch = REMOVED_OUTPUT_RE.exec(output)
  const listedMatch = LISTED_OUTPUT_RE.exec(output)
  const filePath =
    detected.filePath ?? restoredMatch?.[1]?.trim() ?? removedMatch?.[1]?.trim() ?? listedMatch?.[1]?.trim() ?? null
  const file = baseNameOf(filePath) || t('components.native-chat.tool.undoRow.fileFallback', 'file')

  if (call.state === 'running' || (call.state !== 'failed' && call.state !== 'completed' && !output)) {
    return {
      filePath,
      text: t('components.native-chat.tool.undoRow.running', 'Restoring "{{file}}"', { file })
    }
  }
  if (call.state === 'failed' || result?.isError === true) {
    return {
      filePath,
      text: t('components.native-chat.tool.undoRow.failed', 'Could not restore "{{file}}"', { file })
    }
  }
  if (restoredMatch) {
    return {
      filePath,
      text: t('components.native-chat.tool.undoRow.restored', 'Restored "{{file}}" to {{time}}', {
        file: baseNameOf(restoredMatch[1]) || file,
        time: restoredMatch[2]
      })
    }
  }
  if (removedMatch) {
    return {
      filePath,
      text: t('components.native-chat.tool.undoRow.removedNew', 'Removed newly created "{{file}}"', {
        file: baseNameOf(removedMatch[1]) || file
      })
    }
  }
  if (listedMatch || detected.isList) {
    return {
      filePath,
      text: t('components.native-chat.tool.undoRow.listed', 'Checked undo history for "{{file}}"', {
        file: baseNameOf(listedMatch?.[1]) || file
      })
    }
  }
  return {
    filePath,
    text: t('components.native-chat.tool.undoRow.running', 'Restoring "{{file}}"', { file })
  }
}
