// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LOCAL_EXECUTION_HOST_ID } from '../../../shared/execution-host/execution-host'
import {
  clearPelagoIdeAgentComposerDrafts,
  getPelagoIdeAgentComposerDraft,
  hydratePelagoIdeAgentComposerDraftsFromStorage,
  updatePelagoIdeAgentComposerDraft
} from './pelago-ide-agent-composer-drafts'

const STORAGE_KEY = 'pelago.ide.composerDrafts.v1'

describe('pelago-ide-agent-composer-drafts storage eviction', () => {
  beforeEach(() => {
    window.localStorage.clear()
    clearPelagoIdeAgentComposerDrafts()
  })

  afterEach(() => {
    window.localStorage.clear()
    clearPelagoIdeAgentComposerDrafts()
  })

  it('evicts oldest drafts when serialized payload exceeds 64KB instead of skipping localStorage persistence', () => {
    const chunk = 'x'.repeat(15_000)

    updatePelagoIdeAgentComposerDraft(LOCAL_EXECUTION_HOST_ID, 'wt-1', { draft: `1:${chunk}` })
    updatePelagoIdeAgentComposerDraft(LOCAL_EXECUTION_HOST_ID, 'wt-2', { draft: `2:${chunk}` })
    updatePelagoIdeAgentComposerDraft(LOCAL_EXECUTION_HOST_ID, 'wt-3', { draft: `3:${chunk}` })
    updatePelagoIdeAgentComposerDraft(LOCAL_EXECUTION_HOST_ID, 'wt-4', { draft: `4:${chunk}` })
    // Adding a 5th 15KB draft pushes total over 64_000 bytes; oldest draft(s) must be evicted so wt-5 persists.
    updatePelagoIdeAgentComposerDraft(LOCAL_EXECUTION_HOST_ID, 'wt-5', {
      draft: `5:${chunk}`,
      agentMode: 'plan'
    })

    const raw = window.localStorage.getItem(STORAGE_KEY)
    expect(raw).not.toBeNull()
    expect(raw!.length).toBeLessThanOrEqual(64_000)

    hydratePelagoIdeAgentComposerDraftsFromStorage()
    expect(getPelagoIdeAgentComposerDraft(LOCAL_EXECUTION_HOST_ID, 'wt-1').draft).toBe('')
    expect(getPelagoIdeAgentComposerDraft(LOCAL_EXECUTION_HOST_ID, 'wt-5').draft).toBe(`5:${chunk}`)
    expect(getPelagoIdeAgentComposerDraft(LOCAL_EXECUTION_HOST_ID, 'wt-5').agentMode).toBe('plan')
  })
})
