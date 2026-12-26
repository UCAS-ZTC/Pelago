// @vitest-environment happy-dom

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  addNativeChatPendingAttachment,
  clearNativeChatPendingAttachments,
  dropNativeChatPendingAttachmentsWhere,
  failNativeChatPendingAttachment,
  nativeChatPendingAttachmentSnapshot,
  retryNativeChatPendingAttachment,
  settleNativeChatPendingAttachment
} from './native-chat-pending-attachment-cache'
import {
  hasFailedAttachmentRetry,
  resetFailedAttachmentRetryRegistry
} from './native-chat-failed-attachment-retry'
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

  it('restores failed state and re-registers retry handler on synchronous throw or async rejection without sticking pending', async () => {
    let syncAttempt = 0
    const syncRetry = vi.fn(() => {
      syncAttempt += 1
      if (syncAttempt === 1) {
        throw new Error('Disk read failed synchronously')
      }
      settleNativeChatPendingAttachment(SCOPE, 'chip-sync-throw', '/tmp/recovered-sync.png')
    })

    addNativeChatPendingAttachment(SCOPE, {
      id: 'chip-sync-throw',
      path: '',
      pending: true,
      pendingName: 'sync.png'
    })
    failNativeChatPendingAttachment(SCOPE, 'chip-sync-throw', {
      name: 'sync.png',
      reason: 'Initial failure',
      retry: syncRetry
    })

    expect(() => retryNativeChatPendingAttachment(SCOPE, 'chip-sync-throw')).not.toThrow()
    const afterSyncFail = nativeChatPendingAttachmentSnapshot(SCOPE)
    expect(afterSyncFail).toHaveLength(1)
    expect(afterSyncFail[0]?.pending).toBe(false)
    expect(afterSyncFail[0]?.failed).toBe(true)
    expect(afterSyncFail[0]?.failedReason).toBe('Disk read failed synchronously')
    expect(hasFailedAttachmentRetry('chip-sync-throw')).toBe(true)

    // Second retry succeeds cleanly.
    expect(retryNativeChatPendingAttachment(SCOPE, 'chip-sync-throw')).toBe(true)
    expect(nativeChatPendingAttachmentSnapshot(SCOPE)).toHaveLength(0)

    // Async rejection restores failed state and re-registers retry handler.
    let asyncAttempt = 0
    const asyncRetry = vi.fn(async () => {
      asyncAttempt += 1
      if (asyncAttempt === 1) {
        throw new Error('Async upload ECONNRESET')
      }
      settleNativeChatPendingAttachment(SCOPE, 'chip-async-reject', '/tmp/recovered-async.png')
    })

    addNativeChatPendingAttachment(SCOPE, {
      id: 'chip-async-reject',
      path: '',
      pending: true,
      pendingName: 'async.png'
    })
    failNativeChatPendingAttachment(SCOPE, 'chip-async-reject', {
      name: 'async.png',
      reason: 'Initial async failure',
      retry: asyncRetry
    })

    expect(retryNativeChatPendingAttachment(SCOPE, 'chip-async-reject')).toBe(true)
    await Promise.resolve()
    await Promise.resolve()

    const afterAsyncFail = nativeChatPendingAttachmentSnapshot(SCOPE)
    expect(afterAsyncFail).toHaveLength(1)
    expect(afterAsyncFail[0]?.pending).toBe(false)
    expect(afterAsyncFail[0]?.failed).toBe(true)
    expect(afterAsyncFail[0]?.failedReason).toBe('Async upload ECONNRESET')
    expect(hasFailedAttachmentRetry('chip-async-reject')).toBe(true)

    // Retrying again settles cleanly.
    expect(retryNativeChatPendingAttachment(SCOPE, 'chip-async-reject')).toBe(true)
    await Promise.resolve()
    expect(nativeChatPendingAttachmentSnapshot(SCOPE)).toHaveLength(0)
  })

  it('clears failed retry handlers when dropping scopes via dropNativeChatPendingAttachmentsWhere to avoid Blob leaks', () => {
    const leakyScope = 'pane:tab-drop-cleanup-test'
    addNativeChatPendingAttachment(leakyScope, {
      id: 'chip-leak-1',
      path: '',
      pending: true,
      pendingName: 'photo.png'
    })
    failNativeChatPendingAttachment(leakyScope, 'chip-leak-1', {
      name: 'photo.png',
      reason: 'Temporary lock',
      retry: vi.fn()
    })
    expect(hasFailedAttachmentRetry('chip-leak-1')).toBe(true)

    dropNativeChatPendingAttachmentsWhere((scopeKey) => scopeKey === leakyScope)
    expect(nativeChatPendingAttachmentSnapshot(leakyScope)).toHaveLength(0)
    expect(hasFailedAttachmentRetry('chip-leak-1')).toBe(false)
  })
})
