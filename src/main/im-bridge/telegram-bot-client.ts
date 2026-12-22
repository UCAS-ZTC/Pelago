// Pure-TypeScript Telegram official Bot API client & `getUpdates` long-poller (wake-safe, persisted offset).
import { createHash } from 'node:crypto'
import { withReconnectJitter } from '../../shared/network/reconnect-jitter'
import { TelegramBotRpcTransport } from './telegram-bot-rpc'
import {
  TelegramApiError,
  TelegramUpdatesArraySchema,
  type TelegramBotClientOptions,
  type TelegramBotCommand,
  type TelegramInlineButton,
  type TelegramUpdate,
  type TelegramUser
} from './telegram-bot-types'

export { TelegramApiError } from './telegram-bot-types'
export type {
  TelegramBotClientOptions,
  TelegramBotCommand,
  TelegramCallbackQuery,
  TelegramChat,
  TelegramInlineButton,
  TelegramMessage,
  TelegramPollerCallbacks,
  TelegramUpdate,
  TelegramUser
} from './telegram-bot-types'

const POLL_TIMEOUT_SEC = 25
const POLL_HTTP_TIMEOUT_MS = (POLL_TIMEOUT_SEC + 15) * 1000
const CONFLICT_BACKOFF_MS = 15_000

export class TelegramBotClient {
  private readonly rpc: TelegramBotRpcTransport
  private readonly tokenHash: string
  private stopped = true
  private runEpoch = 0
  private offset = 0
  private offsetLoaded = false
  private currentState: 'connecting' | 'connected' | 'disconnected' | 'error' = 'disconnected'
  private pollAbort: AbortController | null = null
  private cancelRetry: ((wake?: boolean) => void) | null = null
  private botUsername: string | undefined

  constructor(private readonly opts: TelegramBotClientOptions) {
    this.rpc = new TelegramBotRpcTransport(opts)
    this.tokenHash = createHash('sha256').update(opts.botToken).digest('hex').slice(0, 32)
  }

  private emitStatus(
    state: 'connecting' | 'connected' | 'disconnected' | 'error',
    error?: string
  ): void {
    this.currentState = state
    try {
      this.opts.callbacks.onStatus(state, error, this.botUsername)
    } catch {
      // Guard poller against throwing status callbacks.
    }
  }

  getMe(signal?: AbortSignal): Promise<TelegramUser> {
    return this.rpc.getMe(signal)
  }

  deleteWebhook(dropPendingUpdates = false, signal?: AbortSignal): Promise<void> {
    return this.rpc.deleteWebhook(dropPendingUpdates, signal)
  }

  setMyCommands(commands: readonly TelegramBotCommand[], signal?: AbortSignal): Promise<void> {
    return this.rpc.setMyCommands(commands, signal)
  }

  sendMessage(
    chatId: string | number,
    text: string,
    options?: {
      markdown?: boolean
      replyToMessageId?: number
      buttons?: readonly (readonly TelegramInlineButton[])[]
      signal?: AbortSignal
    }
  ): Promise<{ messageId: number; messageIds: number[] }> {
    return this.rpc.sendMessage(chatId, text, options)
  }

  editMessageText(
    chatId: string | number,
    messageId: number,
    text: string,
    options?: {
      markdown?: boolean
      buttons?: readonly (readonly TelegramInlineButton[])[]
      signal?: AbortSignal
    }
  ): Promise<void> {
    return this.rpc.editMessageText(chatId, messageId, text, options)
  }

  answerCallbackQuery(
    callbackQueryId: string,
    text?: string,
    showAlert = false,
    signal?: AbortSignal
  ): Promise<void> {
    return this.rpc.answerCallbackQuery(callbackQueryId, text, showAlert, signal)
  }

  downloadFile = (input: { fileId: string; maxBytes: number; signal?: AbortSignal }) =>
    this.rpc.downloadFile(input)

  sendMedia = (input: {
    kind: 'photo' | 'document'
    chatId: string | number
    bytes: Uint8Array
    fileName: string
    contentType: string
    caption?: string
    replyToMessageId?: number
    signal?: AbortSignal
  }) => this.rpc.sendMedia(input)

  start(): void {
    if (!this.stopped) {
      return
    }
    this.stopped = false
    this.runEpoch += 1
    const epoch = this.runEpoch
    void this.runLoop(epoch).catch(() => undefined)
  }

  stop(): void {
    this.stopped = true
    this.runEpoch += 1
    this.cancelRetry?.()
    this.cancelRetry = null
    this.pollAbort?.abort('client-stop')
    this.pollAbort = null
    this.emitStatus('disconnected')
  }

  /** Aborts any stalled in-flight long-poll socket or retry backoff immediately after sleep/wake. */
  notifyHostWake(): void {
    if (!this.stopped) {
      this.cancelRetry?.(true)
      this.pollAbort?.abort('host-wake')
    }
  }

  private isActive(epoch: number): boolean {
    return !this.stopped && this.runEpoch === epoch
  }

  private waitCancellable(ms: number, epoch: number): Promise<boolean> {
    return new Promise((resolve) => {
      if (!this.isActive(epoch)) {
        resolve(false)
        return
      }
      let done = false
      const finish = (ok: boolean) => {
        if (done) {
          return
        }
        done = true
        clearTimeout(timer)
        if (this.cancelRetry === cancel) {
          this.cancelRetry = null
        }
        resolve(ok)
      }
      const cancel = (wake = false) => finish(wake && this.isActive(epoch))
      this.cancelRetry = cancel
      const timer = setTimeout(() => finish(this.isActive(epoch)), ms)
      timer.unref?.()
    })
  }

  private async runOptionalSetup(
    epoch: number,
    signal: AbortSignal,
    task: () => Promise<void>
  ): Promise<void> {
    try {
      await task()
    } catch (err) {
      if (
        signal.aborted ||
        !this.isActive(epoch) ||
        (err instanceof TelegramApiError && err.statusCode === 401)
      ) {
        throw err
      }
    }
  }

  private async runLoop(epoch: number): Promise<void> {
    let failures = 0
    let initialized = false
    while (this.isActive(epoch)) {
      if (!this.offsetLoaded && this.opts.offsetStore) {
        this.offsetLoaded = true
        const saved = await this.opts.offsetStore.load(this.tokenHash).catch(() => 0)
        if (saved > this.offset) {
          this.offset = saved
        }
        if (!this.isActive(epoch)) {
          break
        }
      }
      const ctrl = new AbortController()
      this.pollAbort = ctrl
      const hardDeadline = setTimeout(() => ctrl.abort('poll-deadline'), POLL_HTTP_TIMEOUT_MS)
      hardDeadline.unref?.()
      try {
        if (!initialized) {
          this.emitStatus('connecting')
          const me = await this.rpc.getMe(ctrl.signal)
          if (!this.isActive(epoch)) {
            break
          }
          this.botUsername = me.username ?? me.first_name
          await this.runOptionalSetup(epoch, ctrl.signal, () =>
            this.rpc.deleteWebhook(false, ctrl.signal)
          )
          if (this.opts.commands && this.opts.commands.length > 0) {
            const cmds = this.opts.commands
            await this.runOptionalSetup(epoch, ctrl.signal, () =>
              this.rpc.setMyCommands(cmds, ctrl.signal)
            )
          }
          if (!this.isActive(epoch)) {
            break
          }
          initialized = true
          failures = 0
          this.emitStatus('connected')
        }
        const updates: TelegramUpdate[] = await this.rpc.callMethod(
          'getUpdates',
          TelegramUpdatesArraySchema,
          {
            offset: this.offset,
            limit: 50,
            timeout: POLL_TIMEOUT_SEC,
            allowed_updates: ['message', 'callback_query']
          },
          { signal: ctrl.signal, timeoutMs: POLL_HTTP_TIMEOUT_MS }
        )
        if (!this.isActive(epoch)) {
          break
        }
        failures = 0
        if (this.currentState !== 'connected') {
          this.emitStatus('connected')
        }
        let offsetAdvanced = false
        for (const update of updates) {
          if (update.update_id >= this.offset) {
            this.offset = update.update_id + 1
            offsetAdvanced = true
          }
          if (update.message) {
            const msg = update.message
            void Promise.resolve()
              .then(() => this.opts.callbacks.onMessage(msg))
              .catch(() => undefined)
          }
          if (update.callback_query) {
            const cq = update.callback_query
            void Promise.resolve()
              .then(() => this.opts.callbacks.onCallbackQuery(cq))
              .catch(() => undefined)
          }
        }
        if (offsetAdvanced && this.opts.offsetStore) {
          void this.opts.offsetStore.save(this.tokenHash, this.offset).catch(() => undefined)
        }
      } catch (err) {
        if (!this.isActive(epoch)) {
          break
        }
        if (
          ctrl.signal.aborted &&
          (ctrl.signal.reason === 'host-wake' || ctrl.signal.reason === 'poll-deadline')
        ) {
          continue
        }
        failures += 1
        if (err instanceof TelegramApiError && err.statusCode === 401) {
          this.stopped = true
          this.emitStatus('error', err.message)
          break
        }
        if (err instanceof TelegramApiError && err.statusCode === 409) {
          this.emitStatus(
            'error',
            'Telegram 409 Conflict: another instance or webhook is active for this bot token.'
          )
          await this.waitCancellable(withReconnectJitter(CONFLICT_BACKOFF_MS), epoch)
          continue
        }
        const retryMs =
          err instanceof TelegramApiError && err.retryAfterSec
            ? withReconnectJitter(err.retryAfterSec * 1000)
            : withReconnectJitter(Math.min(30_000, 1000 * 2 ** Math.min(failures - 1, 5)))
        this.emitStatus(
          'error',
          this.rpc.redactToken(err instanceof Error ? err.message : String(err))
        )
        await this.waitCancellable(retryMs, epoch)
      } finally {
        clearTimeout(hardDeadline)
        if (this.pollAbort === ctrl) {
          this.pollAbort = null
        }
      }
    }
  }
}
