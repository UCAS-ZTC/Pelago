// Event-driven session settlement waiter registry for tool-capable pipeline steps (0 polling, race-safe buffering).

export type PipelineSessionSettlement = {
  ok: boolean
  text: string
  structuredResult: Record<string, unknown> | null
  error?: string
}

type SessionTurnWaiter = {
  resolve: (result: PipelineSessionSettlement) => void
  botId: string
  runId: string
}

export class PipelineSessionWaiterRegistry {
  private readonly waiters = new Map<string, SessionTurnWaiter>()
  private readonly pendingSettlements = new Map<string, PipelineSessionSettlement>()
  private readonly runSessions = new Map<string, Set<string>>()
  private readonly sessionBots = new Map<string, string>()
  private readonly isolatedSessions = new Set<string>()

  hasActiveSession(sessionId: string): boolean {
    return this.waiters.has(sessionId) || this.sessionBots.has(sessionId)
  }

  getBoundBotId(sessionId: string): string | null {
    return this.waiters.get(sessionId)?.botId ?? this.sessionBots.get(sessionId) ?? null
  }

  isIsolatedWorktreeSession(sessionId: string): boolean {
    return this.isolatedSessions.has(sessionId)
  }

  registerSession(
    runId: string,
    sessionId: string,
    botId?: string,
    isIsolatedWorktree = false
  ): void {
    let set = this.runSessions.get(runId)
    if (!set) {
      set = new Set()
      this.runSessions.set(runId, set)
    }
    set.add(sessionId)
    if (botId) {
      this.sessionBots.set(sessionId, botId)
    }
    if (isIsolatedWorktree) {
      this.isolatedSessions.add(sessionId)
    }
  }

  unregisterSession(sessionId: string): void {
    this.pendingSettlements.delete(sessionId)
    this.sessionBots.delete(sessionId)
    this.isolatedSessions.delete(sessionId)
    for (const [runId, set] of this.runSessions.entries()) {
      if (set.delete(sessionId) && set.size === 0) {
        this.runSessions.delete(runId)
      }
    }
  }

  waitForTurn(
    runId: string,
    botId: string,
    sessionId: string,
    timeoutMs: number,
    signal: AbortSignal
  ): Promise<PipelineSessionSettlement> {
    const buffered = this.pendingSettlements.get(sessionId)
    if (buffered) {
      this.unregisterSession(sessionId)
      return Promise.resolve(buffered)
    }
    if (signal.aborted) {
      this.unregisterSession(sessionId)
      return Promise.resolve({
        ok: false,
        text: '',
        structuredResult: null,
        error: signal.reason instanceof Error ? signal.reason.message : 'Step aborted.'
      })
    }
    this.registerSession(runId, sessionId, botId)
    return new Promise((resolve) => {
      let settled = false
      const finish = (res: PipelineSessionSettlement) => {
        if (settled) {
          return
        }
        settled = true
        clearTimeout(timer)
        signal.removeEventListener('abort', onAbort)
        this.waiters.delete(sessionId)
        this.unregisterSession(sessionId)
        resolve(res)
      }
      const onAbort = () =>
        finish({
          ok: false,
          text: '',
          structuredResult: null,
          error: signal.reason instanceof Error ? signal.reason.message : 'Step aborted.'
        })
      const timer = setTimeout(
        () =>
          finish({
            ok: false,
            text: '',
            structuredResult: null,
            error: `Step timed out after ${timeoutMs}ms.`
          }),
        timeoutMs
      )
      timer.unref?.()
      signal.addEventListener('abort', onAbort, { once: true })
      this.waiters.set(sessionId, { resolve: finish, botId, runId })
    })
  }

  settle(input: {
    sessionId: string
    ok: boolean
    text: string
    structuredResult?: Record<string, unknown> | null
    error?: string
  }): void {
    const payload: PipelineSessionSettlement = {
      ok: input.ok,
      text: input.text,
      structuredResult: input.structuredResult ?? null,
      error: input.error
    }
    const waiter = this.waiters.get(input.sessionId)
    if (waiter) {
      waiter.resolve(payload)
      return
    }
    // Buffer fast settlements that arrive between preRegisterSession/startBotSession and waitForTurn!
    if (this.sessionBots.has(input.sessionId)) {
      this.pendingSettlements.set(input.sessionId, payload)
    }
  }

  failForBot(botId: string, reason: string): void {
    const targets = new Set<string>()
    for (const [sessionId, waiter] of this.waiters.entries()) {
      if (waiter.botId === botId) {
        targets.add(sessionId)
      }
    }
    for (const [sessionId, boundBotId] of this.sessionBots.entries()) {
      if (boundBotId === botId) {
        targets.add(sessionId)
      }
    }
    for (const sessionId of targets) {
      this.settle({ sessionId, ok: false, text: '', error: reason })
    }
  }

  clear(): void {
    for (const waiter of Array.from(this.waiters.values())) {
      waiter.resolve({
        ok: false,
        text: '',
        structuredResult: null,
        error: 'Pipeline engine disposed.'
      })
    }
    this.waiters.clear()
    this.pendingSettlements.clear()
    this.runSessions.clear()
    this.sessionBots.clear()
    this.isolatedSessions.clear()
  }
}
