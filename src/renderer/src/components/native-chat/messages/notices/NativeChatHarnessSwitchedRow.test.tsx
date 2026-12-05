// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { structuredAgentSessionStatusBlock } from '../../../../../../shared/agent-session/view/structured-agent-session-status-block'
import { nativeChatNoticeLook } from '../../../../../../shared/native-chat/transcript/notices/native-chat-notice'
import { AGENT_SESSION_HARNESS_SWITCHED_PRESENTATION } from '../../../../../../shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch'
import { NativeChatNoticeRow } from './NativeChatNoticeRow'

afterEach(() => {
  cleanup()
})

describe('harness-switched inline notice', () => {
  it('renders an expandable button outside role=separator when switch details exist', () => {
    const block = structuredAgentSessionStatusBlock({
      kind: 'status',
      presentation: AGENT_SESSION_HARNESS_SWITCHED_PRESENTATION,
      text: 'Switched from Claude to Codex',
      harnessSwitch: {
        fromAgent: 'claude',
        toAgent: 'codex',
        toModel: 'gpt-6.2-sol'
      }
    })

    expect(nativeChatNoticeLook(block)).toEqual({
      kind: 'harness-switched',
      fromAgent: 'claude',
      toAgent: 'codex',
      toModel: 'gpt-6.2-sol'
    })

    render(<NativeChatNoticeRow block={block} />)
    const trigger = screen.getByRole('button', { name: /Switched from Claude to Codex/ })
    expect(trigger.textContent).toContain('Claude')
    expect(trigger.textContent).toContain('Codex')
    expect(trigger.textContent).toContain('gpt-6.2-sol')
  })

  it('renders a quiet role=separator divider when no extra switch details are present', () => {
    const block = structuredAgentSessionStatusBlock({
      kind: 'status',
      presentation: AGENT_SESSION_HARNESS_SWITCHED_PRESENTATION,
      text: 'Switched from Claude to Codex',
      harnessSwitch: {
        fromAgent: 'claude',
        toAgent: 'codex'
      }
    })

    render(<NativeChatNoticeRow block={block} />)
    const separator = screen.getByRole('separator', { name: 'Switched from Claude to Codex' })
    expect(separator.textContent).toContain('Claude')
    expect(separator.textContent).toContain('Codex')
  })

  it('does not misclassify an ordinary status notice as a harness switch', () => {
    const block = structuredAgentSessionStatusBlock({
      kind: 'status',
      text: 'Context compacted',
      presentation: 'compaction'
    })
    expect(nativeChatNoticeLook(block)).toEqual({
      kind: 'divider',
      label: 'compaction'
    })
  })
})
