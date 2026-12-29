import { describe, expect, it } from 'vitest'
import enOverlay from '../../../../../shared/i18n/pelago-en.json'
import zhHantOverlay from '../../../../../shared/i18n/pelago-zh-Hant.json'
import zhOverlay from '../../../../../shared/i18n/pelago-zh.json'
import { resumeActivityLabel } from './native-chat-resume-activity-label'

function makeTranslator(overlay: Record<string, unknown>) {
  return (key: string, defaultValueOrOptions?: unknown, maybeVars?: Record<string, unknown>) => {
    const vars =
      typeof defaultValueOrOptions === 'object' && defaultValueOrOptions !== null
        ? (defaultValueOrOptions as Record<string, unknown>)
        : maybeVars
    const fallback = typeof defaultValueOrOptions === 'string' ? defaultValueOrOptions : key
    let cursor: unknown = overlay
    for (const part of key.split('.')) {
      cursor =
        cursor && typeof cursor === 'object' && part in cursor
          ? (cursor as Record<string, unknown>)[part]
          : undefined
    }
    const template = typeof cursor === 'string' ? cursor : fallback
    if (!vars) {
      return template
    }
    return template.replace(/\{\{(\w+)\}\}/g, (_match, name: string) =>
      vars[name] === undefined ? '' : String(vars[name])
    )
  }
}

describe('resumeActivityLabel', () => {
  it.each([
    ['Edit file: MEMORY.md', '编辑文件：MEMORY.md', '編輯檔案：MEMORY.md', 'Edit file: MEMORY.md'],
    ['Write file: report.md', '写入文件：report.md', '寫入檔案：report.md', 'Write file: report.md'],
    ['Delete file: draft.txt', '删除文件：draft.txt', '刪除檔案：draft.txt', 'Delete file: draft.txt'],
    ['Run shell command', '运行终端命令', '執行終端機命令', 'Run shell command'],
    [
      'Read sensitive credential file: .env',
      '读取受保护的文件：.env',
      '讀取受保護的檔案：.env',
      'Read protected file: .env'
    ]
  ])('localizes approval title %s using the shared approval title translator', (raw, zh, zhHant, en) => {
    const activity = {
      state: 'blocked' as const,
      prompts: [{ kind: 'approval' as const, label: raw }],
      tasks: []
    }
    const zhLabel = resumeActivityLabel(activity, makeTranslator(zhOverlay) as never)
    expect(zhLabel?.summary).toContain(zh)
    expect(zhLabel?.detail).toBe(zh)

    const zhHantLabel = resumeActivityLabel(activity, makeTranslator(zhHantOverlay) as never)
    expect(zhHantLabel?.summary).toContain(zhHant)
    expect(zhHantLabel?.detail).toBe(zhHant)

    const enLabel = resumeActivityLabel(activity, makeTranslator(enOverlay) as never)
    expect(enLabel?.summary).toBe(`Waiting for your approval: ${en}`)
    expect(enLabel?.detail).toBe(en)
  })

  it('keeps question prompts untouched', () => {
    const label = resumeActivityLabel(
      {
        state: 'blocked',
        prompts: [{ kind: 'question', label: 'Edit file: should I keep the draft?' }],
        tasks: []
      },
      makeTranslator(zhOverlay) as never
    )
    expect(label?.detail).toBe('Edit file: should I keep the draft?')
  })
})
