import type { RuntimeNotifier } from './runtime-notifier-contract'
import type {
  ArchivedChatTabCloseReply,
  ArchivedChatTabCloseRequest
} from '../../../../shared/workspace-layout/client-views/session-tab-close'
import { OrcaRuntimeWithPtyController } from '../../terminal/lifecycle/orca-runtime-pty-controller'

export abstract class RuntimeNotifierBinding extends OrcaRuntimeWithPtyController {
  setNotifier(notifier: RuntimeNotifier | null): void {
    this.notifier = notifier
    if (notifier) {
      this.repositoryForkBackfill.start()
      queueMicrotask(() => this.retrySleptMailboxWakes())
    }
  }

  /** Asks an attached window to verify pin/active/draft state and close an archived chat tab; null if windowless. */
  closeArchivedChatTabInHostWindow(
    request: Omit<ArchivedChatTabCloseRequest, 'requestId'>
  ): Promise<Omit<ArchivedChatTabCloseReply, 'requestId'>> | null {
    return this.notifier?.closeArchivedChatTab
      ? this.notifier.closeArchivedChatTab(request)
      : null
  }

  protected countTerminalSideEffectConsumingClientEventListeners(): number {
    return this.clientEvents.countTerminalSideEffectConsumers()
  }
}
