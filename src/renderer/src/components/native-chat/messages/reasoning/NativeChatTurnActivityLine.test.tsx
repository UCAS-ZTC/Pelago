// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NativeChatLiveLine } from '../../../../../../shared/native-chat/transcript/row-content/native-chat-live-line'

const translations = vi.hoisted(() => ({ map: {} as Record<string, string> }))

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (key: string, fallback: string, params?: Record<string, string | number>) => {
    const template = translations.map[key] ?? fallback
    return params
      ? Object.entries(params).reduce(
          (acc, [k, v]) => acc.replaceAll(`{{${k}}}`, String(v)),
          template
        )
      : template
  }
}))

import { NativeChatTurnActivityLine } from './NativeChatTurnActivityLine'

function waitingLine(waitingFor: string): NativeChatLiveLine {
  return {
    tailRow: 'activity',
    thinking: false,
    stopping: false,
    activityText: null,
    waitingFor,
    reasoning: null
  } as unknown as NativeChatLiveLine
}

afterEach(() => {
  cleanup()
  translations.map = {}
})

describe('NativeChatTurnActivityLine waiting wording', () => {
  it('shows plain waiting-for-model wording for Pelago Direct (both English and localized labels)', () => {
    const first = render(<NativeChatTurnActivityLine line={waitingLine('Pelago Direct')} />)
    expect(screen.getByText('Waiting for the model to answer…')).toBeTruthy()
    expect(screen.queryByText(/Pelago Direct/)).toBeNull()
    first.unmount()

    translations.map = {
      'pelago.ide.directAgentLabel': 'Pelago 内置',
      'pelago.chat.waitingForModel': '正在等模型回答…',
      'components.native-chat.status.waitingFor': '正在等待 {{agent}}…'
    }
    render(<NativeChatTurnActivityLine line={waitingLine('Pelago 内置')} />)
    expect(screen.getByText('正在等模型回答…')).toBeTruthy()
    expect(screen.queryByText(/Pelago 内置/)).toBeNull()
  })

  it('keeps the external program name when waiting for Claude Code or Codex', () => {
    const first = render(<NativeChatTurnActivityLine line={waitingLine('Claude Code')} />)
    expect(screen.getByText('Waiting for Claude Code…')).toBeTruthy()
    first.unmount()

    translations.map = {
      'pelago.ide.directAgentLabel': 'Pelago 内置',
      'pelago.chat.waitingForModel': '正在等模型回答…',
      'components.native-chat.status.waitingFor': '正在等待 {{agent}}…'
    }
    render(<NativeChatTurnActivityLine line={waitingLine('Codex')} />)
    expect(screen.getByText('正在等待 Codex…')).toBeTruthy()
  })
})
