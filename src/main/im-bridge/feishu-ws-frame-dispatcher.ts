// Feishu `pbbp2` DATA frame dispatch: event/card dedup, immediate 3s ACK, bounded card toast response.
import type WebSocket from 'ws'
import { BoundedMap } from '../../shared/collections/bounded-map'
import { redactSecretLike } from '../../shared/crash-reporting/crash-report-redaction'
import { sliceAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'
import { buildPbbp2AckFrame, pbbp2HeaderValue, type Pbbp2Frame } from './feishu-pbbp2-codec'
import type { FeishuCardActionResponse, FeishuWsCallbacks } from './feishu-ws-endpoint'
import {
  FeishuFrameReassembler,
  parseJsonRecord,
  toJsonRecord
} from './feishu-ws-frame-reassembler'

const MAX_DEDUP_ENTRIES = 2048
const MAX_CARD_CALLBACK_MS = 2_400
const textDecoder = new TextDecoder('utf-8', { fatal: false })

function safeCardErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || 'Action failed.')
  return sliceAtCodeUnitLimit(redactSecretLike(raw).replace(/\s+/g, ' ').trim() || 'Action failed.', 180)
}

function raceCardCallback(
  invoke: () => Promise<FeishuCardActionResponse | null | undefined>,
  onLateResult?: (res: FeishuCardActionResponse) => void,
  onLateError?: (message: string) => void
): Promise<FeishuCardActionResponse | null> {
  return new Promise((resolve) => {
    let settled = false
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true
        resolve(null)
      }
    }, MAX_CARD_CALLBACK_MS)
    timer.unref?.()
    void Promise.resolve()
      .then(invoke)
      .then(
        (res) => {
          if (!settled) {
            settled = true
            clearTimeout(timer)
            resolve(res ?? null)
          } else if (res) {
            onLateResult?.(res)
          }
        },
        (err: unknown) => {
          const msg = safeCardErrorMessage(err)
          if (!settled) {
            settled = true
            clearTimeout(timer)
            // Return generic toast on unverified fast-path throw so internal exceptions never leak.
            resolve({ toast: { type: 'error', content: 'Action failed.' } })
          } else {
            onLateError?.(msg)
          }
        }
      )
  })
}

export class FeishuDataFrameDispatcher {
  private readonly reassembler = new FeishuFrameReassembler()
  private readonly dedup = new BoundedMap<string, number>({ maxEntries: MAX_DEDUP_ENTRIES })

  constructor(private readonly callbacks: FeishuWsCallbacks) {}

  clear(): void {
    this.reassembler.clear()
  }

  async handleDataFrame(ws: WebSocket, frame: Pbbp2Frame): Promise<void> {
    const fullBytes = this.reassembler.push(frame)
    if (!fullBytes) {
      return
    }
    const startedAt = Date.now()
    const parsed = parseJsonRecord(textDecoder.decode(fullBytes))
    if (!parsed) {
      this.sendAck(ws, frame, { code: 500 }, startedAt)
      return
    }
    const frameType = pbbp2HeaderValue(frame, 'type')
    const header = toJsonRecord(parsed.header)
    const event = toJsonRecord(parsed.event)
    const msgObj = toJsonRecord(event?.message)
    const eventType = typeof header?.event_type === 'string' ? header.event_type : ''
    const eventId = typeof header?.event_id === 'string' ? header.event_id : ''
    const messageId = typeof msgObj?.message_id === 'string' ? msgObj.message_id : ''
    const isCard = frameType === 'card' || eventType === 'card.action.trigger'
    const rawId = isCard ? eventId : messageId || eventId
    const dedupKey = rawId ? `${isCard ? 'card' : `ev:${eventType}`}:${rawId}` : ''
    if (dedupKey && this.dedup.has(dedupKey)) {
      this.sendAck(ws, frame, { code: 200 }, startedAt)
      return
    }
    if (dedupKey) {
      this.dedup.set(dedupKey, startedAt)
    }
    if (isCard) {
      const ctx = toJsonRecord(event?.context)
      const operator = toJsonRecord(event?.operator)
      const operatorOpenId = typeof operator?.open_id === 'string' ? operator.open_id.trim() : ''
      const openMessageId =
        typeof ctx?.open_message_id === 'string' ? ctx.open_message_id.trim() : ''
      const openChatId = typeof ctx?.open_chat_id === 'string' ? ctx.open_chat_id.trim() : ''
      const notifyLateError = (errorMessage: string) => {
        if ((operatorOpenId || openChatId) && this.callbacks.onLateCardError) {
          void Promise.resolve(
            this.callbacks.onLateCardError({
              ...(operatorOpenId ? { operatorOpenId } : {}),
              ...(openMessageId ? { openMessageId } : {}),
              ...(openChatId ? { openChatId } : {}),
              errorMessage
            })
          ).catch(() => undefined)
        }
      }
      const cardResp = await raceCardCallback(
        () => this.callbacks.onCardAction(parsed),
        (lateRes) => {
          let errorAlreadyNotified = false
          if (lateRes.toast?.type === 'error') {
            errorAlreadyNotified = true
            notifyLateError(safeCardErrorMessage(lateRes.toast.content))
          }
          if (operatorOpenId && openMessageId && lateRes.card?.data && this.callbacks.onLateCardUpdate) {
            void Promise.resolve(
              this.callbacks.onLateCardUpdate(openMessageId, lateRes.card.data, {
                operatorOpenId,
                ...(openChatId ? { openChatId } : {})
              })
            ).catch((patchErr: unknown) => {
              if (!errorAlreadyNotified) {
                notifyLateError(safeCardErrorMessage(patchErr))
              }
            })
          }
        },
        notifyLateError
      )
      const ack = cardResp
        ? { code: 200, data: Buffer.from(JSON.stringify(cardResp), 'utf8').toString('base64') }
        : { code: 200 }
      this.sendAck(ws, frame, ack, startedAt)
      return
    }
    this.sendAck(ws, frame, { code: 200 }, startedAt)
    void Promise.resolve()
      .then(() => this.callbacks.onEvent(eventType, parsed))
      .catch(() => undefined)
  }

  private sendAck(
    ws: WebSocket,
    frame: Pbbp2Frame,
    ack: { code: number; data?: string },
    startedAt: number
  ): void {
    if (ws.readyState !== 1) {
      return
    }
    try {
      ws.send(buildPbbp2AckFrame(frame, ack, Date.now() - startedAt))
    } catch {
      // Socket closed mid-ACK; reconnect handles recovery.
    }
  }
}
