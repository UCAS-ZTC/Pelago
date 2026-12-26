// Pure-TypeScript Telegram official Bot API client & `getUpdates` long-poller (wake-safe, persisted offset).
import { createHash } from 'node:crypto'
import { withReconnectJitter } from '../../shared/network/reconnect-jitter'
import { sanitizeTelegramBotCommands } from './telegram-bot-diagnostics'
import { TelegramBotRpcTransport } from './telegram-bot-rpc'
import {
  TelegramApiError,
  TelegramUpdatesArraySchema,
  type TelegramBotClientOptions,
  type TelegramBotCommand,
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
const POLL_BACKSTOP_MS = POLL_HTTP_TIMEOUT_MS + 5_000
const INIT_HTTP_TIMEOUT_MS = 30_000
const CONFLICT_BACKOFF_MS = 15_000
const MAX_RETRY_AFTER_SEC = 300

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

  getMe = (signal?: AbortSignal): Promise<TelegramUser> => this.rpc.getMe(signal)
  deleteWebhook = (dropPendingUpdates = false, signal?: AbortSignal): Promise<void> =>
    this.rpc.deleteWebhook(dropPendingUpdates, signal)
  setMyCommands = (commands: readonly TelegramBotCommand[], signal?: AbortSignal): Promise<void> =>
    this.rpc.setMyCommands(commands, signal)
  sendMessage = (
    chatId: string | number,
    text: string,
    options?: Parameters<TelegramBotRpcTransport['sendMessage']>[2]
  ): Promise<{ messageId: number; messageIds: number[] }> => this.rpc.sendMessage(chatId, text, options)
  sendRichMessage = (
    chatId: string | number,
    markdown: string,
    options?: Parameters<TelegramBotRpcTransport['sendRichMessage']>[2]
  ): Promise<{ messageId: number; messageIds: number[]; suppressed?: boolean }> =>
    this.rpc.sendRichMessage(chatId, markdown, options)
  editMessageText = (
    chatId: string | number,
    messageId: number,
    text: string,
    options?: Parameters<TelegramBotRpcTransport['editMessageText']>[3]
  ): Promise<void> => this.rpc.editMessageText(chatId, messageId, text, options)
  answerCallbackQuery = (
    callbackQueryId: string,
    text?: string,
    showAlert = false,
    signal?: AbortSignal
  ): Promise<void> => this.rpc.answerCallbackQuery(callbackQueryId, text, showAlert, signal)
  downloadFile = (input: Parameters<TelegramBotRpcTransport['downloadFile']>[0]) =>
    this.rpc.downloadFile(input)
  sendMedia = (input: Parameters<TelegramBotRpcTransport['sendMedia']>[0]) =>
    this.rpc.sendMedia(input)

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
    task: () => Promise<void>,
    onSoftError?: (err: unknown) => void
  ): Promise<boolean> {
    try {
      await task()
      return true
    } catch (err) {
      if (signal.aborted || !this.isActive(epoch) || (err instanceof TelegramApiError && err.statusCode === 401)) {
        throw err
      }
      onSoftError?.(err)
      return false
    }
  }

  private async runLoop(epoch: number): Promise<void> {
    let failures = 0
    let consecutiveDeadlines = 0
    let initialized = false
    let commandsSynced = false
    let recoveringConflict = false
    while (this.isActive(epoch)) {
      if (!this.offsetLoaded && this.opts.offsetStore) {
        const saved = await this.opts.offsetStore.load(this.tokenHash).catch(() => 0)
        if (!this.isActive(epoch)) { break }
        if (saved > this.offset) { this.offset = saved }
        this.offsetLoaded = true
      }
      const ctrl = new AbortController()
      this.pollAbort = ctrl
      let hardDeadline: ReturnType<typeof setTimeout> | null = null
      const armDeadline = (ms: number, reason: string) => {
        if (hardDeadline) { clearTimeout(hardDeadline) }
        hardDeadline = setTimeout(() => ctrl.abort(reason), ms)
        hardDeadline.unref?.()
      }
      const clearPollState = () => {
        if (hardDeadline) { clearTimeout(hardDeadline); hardDeadline = null }
        if (this.pollAbort === ctrl) { this.pollAbort = null }
      }
      try {
        if (!initialized) {
          armDeadline(INIT_HTTP_TIMEOUT_MS, 'init-deadline')
          this.emitStatus('connecting')
          const me = await this.rpc.getMe(ctrl.signal)
          if (!this.isActive(epoch)) { break }
          this.botUsername = me.username ?? me.first_name
          await this.runOptionalSetup(epoch, ctrl.signal, () => this.rpc.deleteWebhook(false, ctrl.signal))
          if (!commandsSynced && this.opts.commands && this.opts.commands.length > 0) {
            const cmds = sanitizeTelegramBotCommands(this.opts.commands)
            const synced = await this.runOptionalSetup(
              epoch,
              ctrl.signal,
              () => this.rpc.setMyCommands(cmds, ctrl.signal),
              (err) => {
                this.opts.callbacks.onCommandSync?.({
                  ok: false, count: 0,
                  error: this.rpc.redactToken(err instanceof Error ? err.message : String(err))
                })
              }
            )
            if (synced && cmds.length > 0) {
              commandsSynced = true
              this.opts.callbacks.onCommandSync?.({ ok: true, count: cmds.length })
            }
          }
          if (!this.isActive(epoch)) { break }
          initialized = true
          failures = 0
          if (!recoveringConflict) { this.emitStatus('connected') }
        }
        armDeadline(POLL_BACKSTOP_MS, 'poll-deadline')
        const updates: TelegramUpdate[] = await this.rpc.callMethod(
          'getUpdates',
          TelegramUpdatesArraySchema,
          { offset: this.offset, limit: 50, timeout: POLL_TIMEOUT_SEC, allowed_updates: ['message', 'callback_query'] },
          { signal: ctrl.signal, timeoutMs: POLL_HTTP_TIMEOUT_MS }
        )
        if (!this.isActive(epoch)) { break }
        failures = 0
        consecutiveDeadlines = 0
        recoveringConflict = false
        if (this.currentState !== 'connected') { this.emitStatus('connected') }
        let offsetAdvanced = false
        for (const update of updates) {
          if (update.update_id >= this.offset) { this.offset = update.update_id + 1; offsetAdvanced = true }
          if (update.message) {
            const msg = update.message
            void Promise.resolve().then(() => this.opts.callbacks.onMessage(msg)).catch(() => undefined)
          }
          if (update.callback_query) {
            const cq = update.callback_query
            void Promise.resolve().then(() => this.opts.callbacks.onCallbackQuery(cq)).catch(() => undefined)
          }
        }
        if (offsetAdvanced && this.opts.offsetStore) {
          void this.opts.offsetStore.save(this.tokenHash, this.offset).catch(() => undefined)
        }
      } catch (err) {
        clearPollState()
        if (!this.isActive(epoch)) { break }
        if (ctrl.signal.aborted && ctrl.signal.reason === 'host-wake') {
          consecutiveDeadlines = 0
          continue
        }
        if (ctrl.signal.aborted && initialized && ctrl.signal.reason === 'poll-deadline') {
          consecutiveDeadlines += 1
          if (consecutiveDeadlines < 2) { continue }
        }
        failures += 1
        if (err instanceof TelegramApiError && err.statusCode === 401) {
          this.stopped = true
          this.emitStatus('error', err.message)
          break
        }
        if (err instanceof TelegramApiError && err.statusCode === 409) {
          initialized = false
          recoveringConflict = true
          this.emitStatus('error', 'Telegram 409 Conflict: another instance or webhook is active for this bot token.')
          await this.waitCancellable(withReconnectJitter(CONFLICT_BACKOFF_MS), epoch)
          continue
        }
        const retrySec =
          err instanceof TelegramApiError && err.retryAfterSec
            ? Math.min(MAX_RETRY_AFTER_SEC, Math.max(1, err.retryAfterSec))
            : undefined
        const retryMs = retrySec
          ? withReconnectJitter(retrySec * 1000)
          : withReconnectJitter(Math.min(30_000, 1000 * 2 ** Math.min(failures - 1, 5)))
        this.emitStatus('error', this.rpc.redactToken(err instanceof Error ? err.message : String(err)))
        await this.waitCancellable(retryMs, epoch)
      } finally {
        clearPollState()
      }
    }
  }
}
