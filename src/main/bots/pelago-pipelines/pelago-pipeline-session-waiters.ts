// Event-driven session settlement waiter registry for tool-capable pipeline steps (0 polling).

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
  private readonly runSessions = new Map<string, Set<string>>()

  hasActiveSession(sessionId: string): boolean {
    return this.waiters.has(sessionId)
  }

  registerSession(runId: string, sessionId: string): void {
    let set = this.runSessions.get(runId)
    if (!set) {
      set = new Set()
      this.runSessions.set(runId, set)
    }
    set.add(sessionId)
  }

  waitForTurn(
    runId: string,
    botId: string,
    sessionId: string,
    timeoutMs: number,
    signal: AbortSignal
  ): Promise<PipelineSessionSettlement> {
    if (signal.aborted) {
      return Promise.resolve({
        ok: false,
        text: '',
        structuredResult: null,
        error: signal.reason instanceof Error ? signal.reason.message : 'Step aborted.'
      })
    }
    this.registerSession(runId, sessionId)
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
        const set = this.runSessions.get(runId)
        if (set) {
          set.delete(sessionId)
          if (set.size === 0) {
            this.runSessions.delete(runId)
          }
        }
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
    const waiter = this.waiters.get(input.sessionId)
    if (!waiter) {
      return
    }
    waiter.resolve({
      ok: input.ok,
      text: input.text,
      structuredResult: input.structuredResult ?? null,
      error: input.error
    })
  }

  failForBot(botId: string, reason: string): void {
    for (const [sessionId, waiter] of this.waiters.entries()) {
      if (waiter.botId === botId) {
        this.settle({ sessionId, ok: false, text: '', error: reason })
      }
    }
  }

  clear(): void {
    this.waiters.clear()
    this.runSessions.clear()
  }
}
