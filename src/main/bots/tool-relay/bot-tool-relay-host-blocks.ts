// Per-bot host MCP relay tracking and entry blocklist so muting one server cuts live calls immediately.
import type { RelayAdmission, RelayCall } from './bot-tool-relay-admission'
import { RelayRefusal } from './bot-tool-relay-requests'

export class BotHostMcpBlocklist {
  private readonly hostCalls = new WeakSet<RelayCall>()
  private readonly blockedByBot = new Map<string, ReadonlySet<string>>()
  private readonly callEntries = new WeakMap<RelayCall, string>()

  assertAllowed(botId: string, scope: string, entry: string, endedMessage: string): void {
    if (scope === 'host' && this.blockedByBot.get(botId)?.has(entry) === true) {
      throw new RelayRefusal(404, endedMessage)
    }
  }

  track(call: RelayCall, scope: string, entry: string): void {
    if (scope === 'host') {
      this.hostCalls.add(call)
      this.callEntries.set(call, entry)
    }
  }

  abortAllHost(botId: string, admission: RelayAdmission, reason: symbol): void {
    admission.abortWhere((call) => call.botId === botId && this.hostCalls.has(call), reason)
  }

  apply(
    botId: string,
    entries: readonly string[],
    admission: RelayAdmission,
    reason: symbol
  ): void {
    if (entries.length === 0) {
      this.blockedByBot.delete(botId)
      return
    }
    const blocked = new Set(entries)
    this.blockedByBot.set(botId, blocked)
    admission.abortWhere((call) => {
      if (call.botId !== botId || !this.hostCalls.has(call)) {
        return false
      }
      const entry = this.callEntries.get(call)
      return entry !== undefined && blocked.has(entry)
    }, reason)
  }

  delete(botId: string): void {
    this.blockedByBot.delete(botId)
  }

  clear(): void {
    this.blockedByBot.clear()
  }
}
