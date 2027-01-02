// Which tools a check-up could not check, each once: what was asked and gave no answer, and what the time ran out for.
import type { PelagoRestartCheckUncheckedItem } from '../../../shared/ztc-bots/pelago-restart-check-contract'

type Asked = Omit<PelagoRestartCheckUncheckedItem, 'reason'>

export class UncheckedToolItems {
  private readonly items = new Map<string, PelagoRestartCheckUncheckedItem>()

  constructor(
    private readonly signal: AbortSignal,
    private readonly onPending?: (pending: PelagoRestartCheckUncheckedItem[]) => void
  ) {}

  /** Without a reason it could not be read, or the time was over before it answered. */
  add(asked: Asked, reason?: PelagoRestartCheckUncheckedItem['reason']): void {
    const key = [asked.kind, asked.name ?? '', asked.employeeName ?? ''].join('\0')
    if (!this.items.has(key)) {
      this.items.set(key, { ...asked, reason: reason ?? (this.signal.aborted ? 'timeout' : 'read_failed') })
    }
  }

  /** What is asked next. Should the time run out now, these are the ones without an answer. */
  asking(asked: readonly Asked[]): void {
    this.onPending?.([...this.items.values(), ...asked.map((one) => ({ ...one, reason: 'timeout' as const }))])
  }

  list(): PelagoRestartCheckUncheckedItem[] {
    return [...this.items.values()]
  }
}
