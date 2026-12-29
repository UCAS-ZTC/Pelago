// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { CatalogModel } from '../../../../../shared/agent-session/options/catalog-providers/agent-session-option-catalog-types'
import type { SessionOptionDescriptor } from '../../../../../shared/native-chat/input/native-chat-session-options'
import type { NativeChatComposerImageAttachment } from '../attachments/chips/native-chat-image-attachment'
import { resolveStructuredSessionImageInput } from '../session/options/structured/structured-session-image-input'
import { NativeChatComposerField } from './editor/NativeChatComposerField'
import { nativeChatComposerSendState } from './submit/native-chat-composer-send-state'

afterEach(cleanup)

const noop = () => {}
const ime = {
  isComposing: () => false,
  ownsKeyDown: () => false,
  reset: noop,
  setComposing: noop
}

const IMAGE_ATTACHMENT: NativeChatComposerImageAttachment = {
  id: 'img-1',
  path: '/tmp/screenshot.png',
  previewUrl: 'data:image/png;base64,iVBORw0KGgo='
}

const WARNING_TEXT =
  "The current model can't read images. Switch to a model that supports images, or describe it in text."

function renderField(options: {
  imageAttachments?: readonly NativeChatComposerImageAttachment[]
  imageInput?: 'supported' | 'unsupported' | 'unknown'
  onSend?: () => void
}) {
  const imageAttachments = options.imageAttachments ?? [IMAGE_ATTACHMENT]
  const onSend = options.onSend ?? vi.fn()
  const props = {
    draftScopeKey: 'test:image-input-warning',
    textareaRef: { current: null },
    draft: '',
    disabled: false,
    hasPty: true,
    canSend: true,
    autocomplete: { mode: 'none' as const },
    mentionFiles: { files: [], loading: false, failed: false },
    activeSuggestion: 0,
    notices: [],
    imageAttachments,
    sendButtonDisabled: false,
    isWorking: false,
    hasDraft: imageAttachments.length > 0,
    attachDisabled: false,
    dictationDisabled: false,
    isDictating: false,
    isDictationHoldMode: false,
    imeEnterGesture: ime,
    onDraftChange: noop,
    onTextareaSelect: noop,
    onKeyDown: noop,
    onImeSettled: noop,
    onPaste: noop,
    pickerListboxId: 'test-picker',
    onChoosePickerItem: noop,
    onRetrySkills: noop,
    onChooseMentionFile: noop,
    onRemoveImageAttachment: noop,
    onAttach: noop,
    onDictationToggle: noop,
    onDictationHoldStart: noop,
    onDictationHoldEnd: noop,
    onSend,
    sessionOptionsSurface: null,
    sessionOptionsSnapshot: [],
    imageInput: options.imageInput
  }
  const view = render(
    <TooltipProvider>
      <NativeChatComposerField {...props} />
    </TooltipProvider>
  )
  return {
    ...view,
    onSend,
    rerenderWith: (next: typeof options) => {
      const nextAttachments = next.imageAttachments ?? imageAttachments
      view.rerender(
        <TooltipProvider>
          <NativeChatComposerField
            {...props}
            imageAttachments={nextAttachments}
            hasDraft={nextAttachments.length > 0}
            imageInput={next.imageInput}
          />
        </TooltipProvider>
      )
    }
  }
}

describe('Composer pre-send warning for models without image input', () => {
  it('warns near attachments when an image is attached to an unsupported model, does not block send, and clears once switched to a vision model', () => {
    const onSend = vi.fn()
    const view = renderField({ imageInput: 'unsupported', onSend })
    expect(screen.getByText(WARNING_TEXT)).toBeTruthy()

    // Warning must not block sending.
    const sendButton = screen.getByRole('button', { name: /send/i })
    expect((sendButton as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(sendButton)
    expect(onSend).toHaveBeenCalledTimes(1)

    // Switching to a vision-capable model clears the warning immediately.
    view.rerenderWith({ imageInput: 'supported' })
    expect(screen.queryByText(WARNING_TEXT)).toBeNull()
  })

  it('never warns when model capability is unknown or absent, or when no image is attached', () => {
    renderField({ imageInput: 'unknown' })
    expect(screen.queryByText(WARNING_TEXT)).toBeNull()

    cleanup()
    renderField({ imageInput: undefined })
    expect(screen.queryByText(WARNING_TEXT)).toBeNull()

    cleanup()
    renderField({ imageInput: 'unsupported', imageAttachments: [] })
    expect(screen.queryByText(WARNING_TEXT)).toBeNull()

    // A pending non-image document upload should not trigger the image warning.
    cleanup()
    renderField({
      imageInput: 'unsupported',
      imageAttachments: [{ id: 'doc-1', path: '', pending: true, pendingName: 'report.pdf' }]
    })
    expect(screen.queryByText(WARNING_TEXT)).toBeNull()
  })

  it('keeps send enabled in composer send-state and updates imageInput immediately on model switch', () => {
    const sendState = nativeChatComposerSendState({
      agent: 'pelago-direct',
      draft: '',
      messageDelivery: true,
      imageAttachments: [IMAGE_ATTACHMENT],
      pastedTextSaving: false,
      disabled: false,
      structuredTransport: {
        optionSnapshot: [],
        imageInput: 'unsupported'
      },
      editSession: undefined,
      isWorking: false,
      canStop: false
    })
    expect(sendState.imageInput).toBe('unsupported')
    expect(sendState.sendButtonDisabled).toBe(false)
    expect(sendState.sendBlockedReason).toBeNull()

    const catalogModels: CatalogModel[] = [
      { id: 'deepseek/deepseek-chat', label: 'DeepSeek Chat', supportsVision: false, options: [] },
      { id: 'openai/gpt-4o', label: 'GPT-4o', supportsVision: true, options: [] },
      { id: 'custom/unknown', label: 'Unknown', options: [] }
    ]
    const defaultGptOption: SessionOptionDescriptor = {
      id: 'model',
      label: 'Model',
      category: 'model',
      kind: { type: 'select', currentValue: 'openai/gpt-4o', choices: [] },
      valueSource: 'default',
      transport: 'agent-session',
      settable: true
    }

    // At rest, bot's Model Routing Center default overrides the global catalog default.
    expect(
      resolveStructuredSessionImageInput({
        catalogModels,
        effectiveModelFabric: { providerId: 'deepseek', modelId: 'deepseek-chat' },
        modelOption: defaultGptOption,
        reportedImageInput: 'unsupported'
      })
    ).toBe('unsupported')

    // Local switch to a vision model clears the warning immediately before host reread settles.
    expect(
      resolveStructuredSessionImageInput({
        catalogModels,
        overlayModelId: 'openai/gpt-4o',
        effectiveModelFabric: { providerId: 'deepseek', modelId: 'deepseek-chat' },
        modelOption: defaultGptOption,
        reportedImageInput: 'unsupported'
      })
    ).toBe('supported')

    // Local switch to a model with unknown capability clears stale unsupported warning.
    expect(
      resolveStructuredSessionImageInput({
        catalogModels,
        overlayModelId: 'custom/unknown',
        modelOption: defaultGptOption,
        reportedImageInput: 'unsupported'
      })
    ).toBe('unknown')

    // Staged next-turn switch to a vision model clears the warning immediately.
    expect(
      resolveStructuredSessionImageInput({
        catalogModels,
        pendingSwitchModelFabric: { providerId: 'openai', modelId: 'gpt-4o' },
        effectiveModelFabric: { providerId: 'deepseek', modelId: 'deepseek-chat' },
        reportedImageInput: 'unsupported'
      })
    ).toBe('supported')
  })
})
