import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  AGENT_SESSION_RESTART_AUTO_CONTINUATION_NOTE,
  AGENT_SESSION_RESTART_CONTINUATION_NOTE
} from '../../../../../../shared/agent-session/lifecycle/stopping/agent-session-restart-continuation'
import { agentSessionRestartNoteText } from './agent-session-restart-note-text'

const REPO_ROOT = path.resolve(import.meta.dirname, '../../../../../../..')

function readOverlayNotice(lang: 'en' | 'zh' | 'zh-Hant', key: string): string {
  const catalog = JSON.parse(
    readFileSync(path.join(REPO_ROOT, `src/shared/i18n/pelago-${lang}.json`), 'utf8')
  ) as { components?: { 'native-chat'?: { notices?: Record<string, string> } } }
  const value = catalog.components?.['native-chat']?.notices?.[key]
  if (typeof value !== 'string') {
    throw new Error(`Missing components.native-chat.notices.${key} in pelago-${lang}.json`)
  }
  return value
}

describe('agentSessionRestartNoteText', () => {
  it('translates the handed-work auto-resume notice cleanly across en, zh, and zh-Hant', () => {
    const enValue = readOverlayNotice('en', 'restartAutoContinued')
    const zhValue = readOverlayNotice('zh', 'restartAutoContinued')
    const zhHantValue = readOverlayNotice('zh-Hant', 'restartAutoContinued')

    // English default passed to t() must match pelago-en.json verbatim.
    expect(enValue).toBe(AGENT_SESSION_RESTART_AUTO_CONTINUATION_NOTE)
    expect(zhValue).toBe('Pelago 重新打开后，已自动接着做这件事')
    expect(zhHantValue).toBe('Pelago 重新開啟後，已自動接著做這件事')

    const makeTranslator = (lang: 'en' | 'zh' | 'zh-Hant') => (key: string, fallback?: string) => {
      if (key === 'components.native-chat.notices.restartAutoContinued') {
        return readOverlayNotice(lang, 'restartAutoContinued')
      }
      return fallback ?? key
    }

    expect(agentSessionRestartNoteText(AGENT_SESSION_RESTART_AUTO_CONTINUATION_NOTE, makeTranslator('en'))).toBe(enValue)
    expect(agentSessionRestartNoteText(AGENT_SESSION_RESTART_AUTO_CONTINUATION_NOTE, makeTranslator('zh'))).toBe(zhValue)
    expect(agentSessionRestartNoteText(AGENT_SESSION_RESTART_AUTO_CONTINUATION_NOTE, makeTranslator('zh-Hant'))).toBe(zhHantValue)
    expect(agentSessionRestartNoteText(AGENT_SESSION_RESTART_CONTINUATION_NOTE, makeTranslator('en'))).toBe(
      AGENT_SESSION_RESTART_CONTINUATION_NOTE
    )
    expect(agentSessionRestartNoteText('unrelated host status', makeTranslator('en'))).toBeUndefined()
  })
})
