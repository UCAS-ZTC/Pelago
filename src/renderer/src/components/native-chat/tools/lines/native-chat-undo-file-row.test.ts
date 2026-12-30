// Tests localized chat row formatting for employee file undo across Pelago Direct and CLI (`pelago bot doc undo`).
import { describe, expect, it } from 'vitest'
import type { Translate } from '@/i18n/use-translate'
import en from '../../../../../../shared/i18n/pelago-en.json'
import zh from '../../../../../../shared/i18n/pelago-zh.json'
import zhHant from '../../../../../../shared/i18n/pelago-zh-Hant.json'
import { formatUndoFileChatRow } from './native-chat-undo-file-row'

function makeTranslator(catalog: Record<string, unknown>): Translate {
  const resolveKey = (key: string): string | undefined => {
    let cur: unknown = catalog
    for (const part of key.split('.')) {
      if (!cur || typeof cur !== 'object' || !(part in cur)) {
        return undefined
      }
      cur = (cur as Record<string, unknown>)[part]
    }
    return typeof cur === 'string' ? cur : undefined
  }
  return ((key: string, fallback: string, params?: Record<string, unknown>) => {
    let text = resolveKey(key) ?? fallback
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        text = text.replaceAll(`{{${k}}}`, String(v))
      }
    }
    return text
  }) as Translate
}

describe('formatUndoFileChatRow', () => {
  const tEn = makeTranslator(en)
  const tZh = makeTranslator(zh)
  const tZhHant = makeTranslator(zhHant)

  it('renders "已恢复《X》到 14:05 的样子" (and EN / ZH-Hant) for Pelago Direct undo_file_change', () => {
    const call = {
      type: 'tool-call' as const,
      name: 'undo_file_change',
      input: { path: 'docs/预算表.xlsx' },
      state: 'completed' as const
    }
    const result = {
      type: 'tool-result' as const,
      output: 'Restored docs/预算表.xlsx to its 14:05 version (undid 3 changes; 12.0 KB, exact original bytes).',
      isError: false
    }
    expect(formatUndoFileChatRow(call, result, tZh)?.text).toBe('已恢复《预算表.xlsx》到 14:05 的样子')
    expect(formatUndoFileChatRow(call, result, tZhHant)?.text).toBe('已還原《預算表.xlsx》到 14:05 的樣子'.replace('預算表', '预算表'))
    expect(formatUndoFileChatRow(call, result, tEn)?.text).toBe('Restored "预算表.xlsx" to 14:05')
  })

  it('renders the exact same localized row for Antigravity/Codex CLI `pelago bot doc undo` commands', () => {
    const call = {
      type: 'tool-call' as const,
      name: 'run_shell',
      input: { command: 'pelago bot doc undo --file "reports/Q4 Plan.docx"' },
      state: 'completed' as const
    }
    const result = {
      type: 'tool-result' as const,
      output: 'Restored reports/Q4 Plan.docx to its 09:30 version (undid 1 change; 4.5 KB, exact original bytes).',
      isError: false
    }
    expect(formatUndoFileChatRow(call, result, tZh)?.text).toBe('已恢复《Q4 Plan.docx》到 09:30 的样子')
    expect(formatUndoFileChatRow(call, result, tEn)?.text).toBe('Restored "Q4 Plan.docx" to 09:30')
  })

  it('renders removed-new-file, history-list, running, and failed states cleanly', () => {
    const removed = formatUndoFileChatRow(
      { type: 'tool-call', name: 'undo_file_change', input: { path: 'temp.txt' }, state: 'completed' },
      { type: 'tool-result', output: 'Removed newly created temp.txt (undid 1 change).', isError: false },
      tZh
    )
    expect(removed?.text).toBe('已撤销新建的《temp.txt》')

    const listed = formatUndoFileChatRow(
      { type: 'tool-call', name: 'undo_file_change', input: { path: 'temp.txt', list: true }, state: 'completed' },
      { type: 'tool-result', output: 'Undoable changes for temp.txt:\n1. [14:05] Nora', isError: false },
      tZh
    )
    expect(listed?.text).toBe('查看了《temp.txt》的可撤销记录')

    const running = formatUndoFileChatRow(
      { type: 'tool-call', name: 'undo_file_change', input: { path: 'temp.txt' }, state: 'running' },
      undefined,
      tZh
    )
    expect(running?.text).toBe('正在恢复《temp.txt》')

    const failed = formatUndoFileChatRow(
      { type: 'tool-call', name: 'undo_file_change', input: { path: 'temp.txt' }, state: 'failed' },
      { type: 'tool-result', output: 'File was modified externally.', isError: true },
      tZh
    )
    expect(failed?.text).toBe('未能恢复《temp.txt》')
  })

  it('returns null for unrelated tool calls', () => {
    expect(
      formatUndoFileChatRow(
        { type: 'tool-call', name: 'edit_file', input: { path: 'a.txt' }, state: 'completed' },
        undefined,
        tEn
      )
    ).toBeNull()
  })
})
