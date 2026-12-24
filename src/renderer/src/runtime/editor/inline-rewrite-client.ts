import {
  PELAGO_IDE_INLINE_REWRITE_CANCEL_METHOD,
  PELAGO_IDE_INLINE_REWRITE_DELTA_EVENT,
  PELAGO_IDE_INLINE_REWRITE_METHOD,
  type PelagoIdeInlineRewriteCancelResult,
  type PelagoIdeInlineRewriteInput
} from '../../../../shared/rpc-contract/editor/inline-rewrite-params'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { callRuntimeRpc } from '../rpc/calls/runtime-rpc-call'
import { subscribeRuntimeRpc } from '../rpc/subscriptions/runtime-rpc-subscribe'

export {
  PELAGO_IDE_INLINE_REWRITE_CANCEL_METHOD,
  PELAGO_IDE_INLINE_REWRITE_DELTA_EVENT,
  PELAGO_IDE_INLINE_REWRITE_METHOD
}

const LOCAL_RUNTIME_TARGET: RuntimeClientTarget = { kind: 'local' }

export type InlineRewriteRequest = PelagoIdeInlineRewriteInput

export type InlineRewriteHandlers = {
  onDelta: (accumulatedText: string, deltaChunk: string) => void
  onDone: (finalText: string) => void
  onError: (message: string) => void
}

export type InlineRewriteStreamHandle = {
  requestId: string
  cancel: () => void
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : null
}

function formatErrorMessage(error: unknown): string {
  if (typeof error === 'string' && error.trim()) {
    return error
  }
  const record = asRecord(error)
  if (record && typeof record.message === 'string' && record.message.trim()) {
    return record.message
  }
  if (error instanceof Error && error.message.trim()) {
    return error.message
  }
  return 'Inline rewrite failed.'
}

export async function cancelInlineRewrite(
  requestId: string
): Promise<PelagoIdeInlineRewriteCancelResult | null> {
  if (!requestId.trim()) {
    return null
  }
  try {
    return await callRuntimeRpc<PelagoIdeInlineRewriteCancelResult>(
      LOCAL_RUNTIME_TARGET,
      PELAGO_IDE_INLINE_REWRITE_CANCEL_METHOD,
      { requestId }
    )
  } catch {
    return null
  }
}

export function startInlineRewriteStream(
  request: InlineRewriteRequest,
  handlers: InlineRewriteHandlers
): InlineRewriteStreamHandle {
  let settled = false
  let cancelled = false
  let accumulatedText = ''
  let streamSub: { unsubscribe: () => void } | null = null

  const cleanup = (): void => {
    streamSub?.unsubscribe()
    streamSub = null
  }

  const settleDone = (finalText: string): void => {
    if (settled || cancelled) {
      return
    }
    settled = true
    cleanup()
    handlers.onDone(finalText)
  }

  const settleError = (error: unknown): void => {
    if (settled || cancelled) {
      return
    }
    settled = true
    cleanup()
    handlers.onError(formatErrorMessage(error))
  }

  const handleFrame = (raw: unknown): void => {
    if (settled || cancelled) {
      return
    }
    const frame = asRecord(raw)
    if (!frame) {
      return
    }
    if (typeof frame.requestId === 'string' && frame.requestId !== request.requestId) {
      return
    }
    if (frame.type === 'error' || 'error' in frame) {
      settleError('error' in frame ? frame.error : frame)
      return
    }
    if (
      frame.type === 'delta' ||
      frame.event === PELAGO_IDE_INLINE_REWRITE_DELTA_EVENT
    ) {
      const text = typeof frame.text === 'string' ? frame.text : undefined
      const delta = typeof frame.delta === 'string' ? frame.delta : ''
      if (text !== undefined) {
        accumulatedText = text
        handlers.onDelta(accumulatedText, delta)
      } else if (delta) {
        accumulatedText += delta
        handlers.onDelta(accumulatedText, delta)
      }
      return
    }
    if (frame.type === 'done') {
      const finalText = typeof frame.text === 'string' ? frame.text : accumulatedText
      if (frame.aborted === true && !finalText) {
        settleError('Inline rewrite aborted.')
        return
      }
      settleDone(finalText)
    }
  }

  const start = async (): Promise<void> => {
    try {
      streamSub = await subscribeRuntimeRpc(
        LOCAL_RUNTIME_TARGET,
        PELAGO_IDE_INLINE_REWRITE_METHOD,
        request,
        {
          onEvent: handleFrame,
          onError: settleError,
          onClose: () => {
            if (!settled && !cancelled) {
              settleDone(accumulatedText)
            }
          }
        }
      )
      if (cancelled || settled) {
        cleanup()
      }
    } catch (error) {
      settleError(error)
    }
  }

  void start()

  return {
    requestId: request.requestId,
    cancel: () => {
      if (cancelled || settled) {
        return
      }
      cancelled = true
      cleanup()
      void cancelInlineRewrite(request.requestId)
    }
  }
}
