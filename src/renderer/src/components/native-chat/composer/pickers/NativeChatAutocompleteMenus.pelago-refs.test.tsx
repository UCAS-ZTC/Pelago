// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PelagoReferenceCandidate } from '../../../../../../shared/references/pelago-reference-contracts'
import { toPelagoRefMentionValue } from '../../mentions/use-pelago-reference-mentions'

const refMocks = vi.hoisted(() => ({
  candidates: [] as PelagoReferenceCandidate[],
  files: { files: [] as string[], loading: false, failed: false }
}))

vi.mock('../../mentions/use-pelago-reference-mentions', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  usePelagoReferenceMentions: () => ({
    candidates: refMocks.candidates,
    byValue: new Map(
      refMocks.candidates.map((candidate) => [
        `pelago-ref:${candidate.uri}`,
        candidate
      ])
    )
  })
}))

vi.mock('./use-native-chat-mention-files', () => ({
  useNativeChatMentionFiles: () => refMocks.files
}))

import { useNativeChatComposerMentions } from '../../native-chat-composer-room'
import { NativeChatComposerRoomProvider } from '../../NativeChatComposerRoomProvider'
import { NativeChatMentionMenu } from './NativeChatAutocompleteMenus'

const SAMPLE_REF: PelagoReferenceCandidate = {
  uri: 'pelago://task/task-1',
  kind: 'task',
  id: 'task-1',
  title: 'Ship release checklist',
  subtitle: 'Open task',
  updatedAt: 1_700_000_000_000
} as unknown as PelagoReferenceCandidate

const SAMPLE_REF_VALUE = toPelagoRefMentionValue(SAMPLE_REF.uri)

function NonBotComposerHarness({
  onResult
}: {
  onResult?: (result: ReturnType<typeof useNativeChatComposerMentions>) => void
}): React.JSX.Element {
  const mentions = useNativeChatComposerMentions(
    undefined,
    '@',
    {
      autocomplete: { mode: 'mention', query: '', triggerKey: '@:0' },
      completeMention: vi.fn()
    },
    {
      terminalTabId: 'tab-1',
      structuredWorktreeId: 'wt-1'
    }
  )
  onResult?.(mentions)
  return (
    <NativeChatComposerRoomProvider mentions={mentions}>
      <NativeChatMentionMenu
        mention={mentions.listed}
        activeIndex={0}
        listboxId="mention-listbox"
        onChoose={mentions.chooseMention}
      />
    </NativeChatComposerRoomProvider>
  )
}

beforeEach(() => {
  refMocks.candidates = [SAMPLE_REF]
  refMocks.files = { files: [], loading: false, failed: false }
})

afterEach(() => {
  cleanup()
})

describe('NativeChatMentionMenu with pelago:// references in a non-bot workspace', () => {
  it('keeps roomContext null, renders pelago:// references, and never announces No bots', () => {
    let captured: ReturnType<typeof useNativeChatComposerMentions> | null = null
    render(
      <NonBotComposerHarness
        onResult={(result) => {
          captured = result
        }}
      />
    )

    expect(captured).not.toBeNull()
    expect(captured!.roomContext).toBeNull()
    expect(screen.getByText('Ship release checklist')).toBeTruthy()

    const liveRegion = document.querySelector('[aria-live="polite"]')
    expect(liveRegion?.textContent ?? '').not.toContain('No bots')
    expect(liveRegion?.textContent ?? '').toContain('1 reference')
  })

  it('still shows Loading files while files load even when pelago:// references are already listed', () => {
    refMocks.files = { files: [], loading: true, failed: false }
    render(<NonBotComposerHarness />)

    expect(screen.getByText('Ship release checklist')).toBeTruthy()
    expect(screen.getByText('Loading files...')).toBeTruthy()
    expect(document.querySelector('[aria-live="polite"]')?.textContent ?? '').toContain(
      'Loading files...'
    )
    expect(document.querySelector('[aria-live="polite"]')?.textContent ?? '').not.toContain(
      'No bots'
    )
  })

  it('still shows Couldn’t load files when workspace file loading fails alongside pelago:// references', () => {
    refMocks.files = { files: [], loading: false, failed: true }
    render(<NonBotComposerHarness />)

    expect(screen.getByText('Ship release checklist')).toBeTruthy()
    expect(screen.getByText("Couldn't load files")).toBeTruthy()
    expect(document.querySelector('[aria-live="polite"]')?.textContent ?? '').toContain(
      "Couldn't load files"
    )
    expect(document.querySelector('[aria-live="polite"]')?.textContent ?? '').not.toContain(
      'No bots'
    )
  })

  it('preserves workspace-file mention menu defaults when pelago:// references are present', () => {
    refMocks.files = { files: ['src/index.ts'], loading: false, failed: false }
    render(<NonBotComposerHarness />)

    expect(screen.getByText('Ship release checklist')).toBeTruthy()
    expect(screen.getByText('index.ts')).toBeTruthy()
    const liveRegion = document.querySelector('[aria-live="polite"]')
    expect(liveRegion?.textContent ?? '').not.toContain('No bots')
    expect(liveRegion?.textContent ?? '').toContain('1 reference')
    expect(SAMPLE_REF_VALUE).toBe('pelago-ref:pelago://task/task-1')
  })
})
