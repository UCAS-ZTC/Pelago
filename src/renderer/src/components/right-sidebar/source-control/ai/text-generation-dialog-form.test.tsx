// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { getDefaultSettings } from '../../../../../../shared/orca-profiles/constants'
import { SourceControlTextGenerationDialogForm } from './text-generation-dialog-form'

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() }
}))

const initialStoreState = useAppStore.getState()

describe('SourceControlTextGenerationDialogForm with Pelago Direct', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useAppStore.setState(initialStoreState, true)
    useAppStore.setState({
      settings: {
        ...getDefaultSettings('/tmp/pelago'),
        pelagoEnabledExternalAgents: ['claude']
      }
    })
  })

  afterEach(() => {
    cleanup()
    useAppStore.setState(initialStoreState, true)
  })

  it('ignores inherited invalid CLI arguments when Pelago Direct hides the CLI arguments field', () => {
    const onGenerate = vi.fn()
    const onOpenChange = vi.fn()
    const onSaveDefaults = vi.fn()

    render(
      <SourceControlTextGenerationDialogForm
        actionId="commitMessage"
        generateLabel="Generate commit message"
        settings={{ disabledTuiAgents: [], agentCmdOverrides: {} } as never}
        repo={null}
        baseParams={{
          agentId: 'pelago-direct',
          model: 'default',
          commandInputTemplate: '{basePrompt}',
          agentArgs: '--foo "unterminated'
        }}
        saveTargets={[
          {
            target: { type: 'global' },
            label: 'Global default',
            successMessage: 'Saved'
          }
        ]}
        onGenerate={onGenerate}
        onOpenChange={onOpenChange}
        onSaveDefaults={onSaveDefaults}
      />
    )

    expect(screen.queryByLabelText('CLI arguments')).toBeNull()
    const generateBtn = screen.getByRole('button', {
      name: /Generate commit message/i
    }) as HTMLButtonElement
    const saveBtn = screen.getByRole('button', { name: /Save defaults/i }) as HTMLButtonElement

    expect(generateBtn.disabled).toBe(false)
    expect(saveBtn.disabled).toBe(false)

    fireEvent.click(generateBtn)
    expect(onGenerate).toHaveBeenCalledTimes(1)
    expect(onGenerate.mock.calls[0]?.[0]?.agentArgs ?? '').toBe('')
  })
})
