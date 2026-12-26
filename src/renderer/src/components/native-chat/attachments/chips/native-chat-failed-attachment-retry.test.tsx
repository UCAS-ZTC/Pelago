// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  addNativeChatPendingAttachment,
  clearNativeChatPendingAttachments,
  failNativeChatPendingAttachment,
  nativeChatPendingAttachmentSnapshot,
  retryNativeChatPendingAttachment,
  settleNativeChatPendingAttachment
} from './native-chat-pending-attachment-cache'
import { resetFailedAttachmentRetryRegistry } from './native-chat-failed-attachment-retry'
import { nativeChatImageSendBlock, nativeChatImagesHoldSend } from './native-chat-image-reattach'
import { NativeChatImageAttachmentPreview } from './NativeChatImageAttachmentPreview'
import { updateNativeChatComposerDraft } from '../../drafts/native-chat-composer-draft-store'

let container: HTMLDivElement
let root: ReturnType<typeof createRoot>

const SCOPE = 'pane:failed-attachment-test'

beforeEach(() => {
  clearNativeChatPendingAttachments(SCOPE)
  updateNativeChatComposerDraft(SCOPE, { text: '', images: [] }, 'immediate')
  resetFailedAttachmentRetryRegistry()
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  clearNativeChatPendingAttachments(SCOPE)
  updateNativeChatComposerDraft(SCOPE, { text: '', images: [] }, 'immediate')
  resetFailedAttachmentRetryRegistry()
})

describe('Failed attachment inline retry', () => {
  it('retains failed chip in pending cache, blocks Send, and recovers cleanly on inline Retry', async () => {
    let attempts = 0
    const retryHandler = vi.fn(() => {
      attempts += 1
      settleNativeChatPendingAttachment(SCOPE, 'chip-1', '/tmp/report.png')
    })

    addNativeChatPendingAttachment(SCOPE, {
      id: 'chip-1',
      path: '',
      pending: true,
      pendingName: 'report.png'
    })

    const marked = failNativeChatPendingAttachment(SCOPE, 'chip-1', {
      name: 'report.png',
      reason: 'File is currently locked',
      retry: retryHandler
    })
    expect(marked).toBe(true)

    const failedSnapshot = nativeChatPendingAttachmentSnapshot(SCOPE)
    expect(failedSnapshot).toHaveLength(1)
    expect(failedSnapshot[0]?.failed).toBe(true)
    expect(failedSnapshot[0]?.failedName).toBe('report.png')
    expect(failedSnapshot[0]?.failedReason).toBe('File is currently locked')

    // Send must remain blocked while a failed attachment chip is present.
    expect(nativeChatImagesHoldSend(failedSnapshot)).toBe(true)
    expect(nativeChatImageSendBlock(failedSnapshot).reason).toContain('Retry or remove')

    // Trigger inline retry -> moves back to pending, invokes handler, settles cleanly.
    const retried = retryNativeChatPendingAttachment(SCOPE, 'chip-1')
    expect(retried).toBe(true)
    expect(retryHandler).toHaveBeenCalledTimes(1)
    expect(attempts).toBe(1)
    expect(nativeChatPendingAttachmentSnapshot(SCOPE)).toHaveLength(0)
  })

  it('renders failed attachment pill with error indicator, inline Retry button, and Remove button', () => {
    const onRetry = vi.fn()
    const onRemove = vi.fn()

    act(() => {
      root.render(
        <NativeChatImageAttachmentPreview
          attachment={{
            id: 'chip-err-1',
            path: '',
            failed: true,
            failedName: 'architecture.png',
            failedReason: 'Permission denied'
          }}
          number={2}
          onRetry={onRetry}
          onRemove={onRemove}
        />
      )
    })

    const pill = container.querySelector('[data-native-chat-failed-attachment="chip-err-1"]')
    expect(pill).not.toBeNull()
    expect(pill?.textContent).toContain('architecture.png')
    expect(pill?.textContent).toContain('Upload failed')
    expect(pill?.textContent).toContain('#2')

    const retryBtn = container.querySelector<HTMLButtonElement>(
      '[data-native-chat-attachment-retry="chip-err-1"]'
    )!
    expect(retryBtn).not.toBeNull()
    act(() => retryBtn.click())
    expect(onRetry).toHaveBeenCalledWith('chip-err-1')

    const removeBtn = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Remove attachment"]'
    )!
    expect(removeBtn).not.toBeNull()
    act(() => removeBtn.click())
    expect(onRemove).toHaveBeenCalledWith('chip-err-1')
  })
})
