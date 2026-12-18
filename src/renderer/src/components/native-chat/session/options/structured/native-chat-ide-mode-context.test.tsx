// @vitest-environment happy-dom
import { useMemo } from 'react'
import { cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  SessionOptionDescriptor,
  SessionOptionsSurface
} from '../../../../../../../shared/native-chat/input/native-chat-session-options'
import {
  decorateIdeModeOutgoingText,
  IDE_ASK_MODE_PROMPT_PREFIX,
  NativeChatIdeModeContext,
  useNativeChatIdeModeSync,
  type NativeChatIdeAgentMode
} from './native-chat-ide-mode-context'

afterEach(cleanup)

function makeSnapshot(currentValue: 'default' | 'plan'): SessionOptionDescriptor[] {
  return [
    {
      id: 'interactionMode',
      label: 'Mode',
      valueSource: 'reported',
      transport: 'agent-session',
      settable: true,
      kind: {
        type: 'select',
        currentValue,
        choices: [
          { value: 'default', label: 'Agent' },
          { value: 'plan', label: 'Plan' }
        ]
      }
    }
  ]
}

function Harness({
  snapshot,
  surface,
  onDecorated
}: {
  snapshot: SessionOptionDescriptor[]
  surface: SessionOptionsSurface
  onDecorated?: (fn: ((text: string) => string) | null) => void
}) {
  const sync = useNativeChatIdeModeSync({ optionSnapshot: snapshot, optionSurface: surface })
  onDecorated?.(sync?.decorateOutgoingText ?? null)
  return null
}

function TestIdeModeProvider({
  agentMode,
  modeChangeVersion,
  onInteractionModeSynced,
  children
}: {
  agentMode: NativeChatIdeAgentMode
  modeChangeVersion: number
  onInteractionModeSynced: (interactionMode: 'default' | 'plan') => void
  children: React.ReactNode
}) {
  const value = useMemo(
    () => ({ agentMode, modeChangeVersion, onInteractionModeSynced }),
    [agentMode, modeChangeVersion, onInteractionModeSynced]
  )
  return <NativeChatIdeModeContext.Provider value={value}>{children}</NativeChatIdeModeContext.Provider>
}

describe('native-chat-ide-mode-context (H-01)', () => {
  it('decorates outgoing prompts with read-only Ask prefix only in ask mode without double-prefixing', () => {
    expect(decorateIdeModeOutgoingText('Explain auth', 'agent')).toBe('Explain auth')
    expect(decorateIdeModeOutgoingText('Explain auth', 'plan')).toBe('Explain auth')
    expect(decorateIdeModeOutgoingText('   ', 'ask')).toBe('   ')
    expect(decorateIdeModeOutgoingText('Explain auth', 'ask')).toBe(
      `${IDE_ASK_MODE_PROMPT_PREFIX}Explain auth`
    )
    expect(
      decorateIdeModeOutgoingText(`${IDE_ASK_MODE_PROMPT_PREFIX}Explain auth`, 'ask')
    ).toBe(`${IDE_ASK_MODE_PROMPT_PREFIX}Explain auth`)
  })

  it('pushes IDE mode changes to active session interactionMode (including deferred admission) and syncs external exits back', async () => {
    const setOption = vi.fn().mockResolvedValue({ snapshot: [] })
    let admitted = false
    const surface: SessionOptionsSurface = {
      getSnapshot: () => [],
      admits: () => admitted,
      setOption,
      invokeAction: async () => ({ snapshot: [] }),
      subscribe: () => () => {}
    }
    const onInteractionModeSynced = vi.fn()
    const decorated: { fn: ((text: string) => string) | null } = { fn: null }

    const renderWith = (
      agentMode: NativeChatIdeAgentMode,
      modeChangeVersion: number,
      snapshot: SessionOptionDescriptor[]
    ) => (
      <TestIdeModeProvider
        agentMode={agentMode}
        modeChangeVersion={modeChangeVersion}
        onInteractionModeSynced={onInteractionModeSynced}
      >
        <Harness
          snapshot={snapshot}
          surface={surface}
          onDecorated={(fn) => {
            decorated.fn = fn
          }}
        />
      </TestIdeModeProvider>
    )

    const { rerender } = render(renderWith('agent', 0, makeSnapshot('default')))
    expect(setOption).not.toHaveBeenCalled()

    // User switches to Plan while options admission is not yet ready; defers until admitted.
    rerender(renderWith('plan', 1, makeSnapshot('default')))
    expect(setOption).not.toHaveBeenCalled()

    admitted = true
    rerender(renderWith('plan', 1, makeSnapshot('default')))
    await waitFor(() => expect(setOption).toHaveBeenCalledWith('interactionMode', 'plan'))

    // Runtime reports 'plan' as settled; should not emit spurious external sync.
    rerender(renderWith('plan', 1, makeSnapshot('plan')))
    expect(onInteractionModeSynced).not.toHaveBeenCalled()

    // Switching to Ask applies read-only prefix and keeps interactionMode='plan'.
    rerender(renderWith('ask', 2, makeSnapshot('plan')))
    expect(decorated.fn?.('Check routes')).toBe(`${IDE_ASK_MODE_PROMPT_PREFIX}Check routes`)

    // Switching back to Agent calls setOption('interactionMode', 'default').
    rerender(renderWith('agent', 3, makeSnapshot('plan')))
    await waitFor(() => expect(setOption).toHaveBeenCalledWith('interactionMode', 'default'))

    // Runtime acknowledges 'default', then an external /plan command flips snapshot to 'plan'.
    rerender(renderWith('agent', 3, makeSnapshot('default')))
    rerender(renderWith('agent', 3, makeSnapshot('plan')))
    await waitFor(() => expect(onInteractionModeSynced).toHaveBeenCalledWith('plan'))
  })
})
