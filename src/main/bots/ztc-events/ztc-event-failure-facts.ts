// What a failure event tells the employee who looks into it.
import {
  isFinalAutomationRunStatus,
  type AutomationRun
} from '../../../shared/automations/history/automation-run'
import { sanitizePelagoUserText } from '../../../shared/i18n/pelago-brand-copy'
import type { EventWordsLocale } from '../../../shared/ztc-events/ztc-event-result-words'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { resolveBriefingLocale } from '../pelago-org/pelago-delegation-briefing-copy'
import { resolveActiveOrgPreambleLocale } from '../ztc-shared/ztc-shared-topics-preamble'

/** A failed turn always says why, or where to look when no reason was recorded. */
export function turnFailureResult(
  failed: boolean,
  input: { sessionId: string; assistantText?: string }
): { error?: string } {
  if (!failed) {
    return {}
  }
  const reason = input.assistantText?.trim()
  return {
    error: reason
      ? reason.slice(0, 500)
      : `The turn failed and no reason was recorded. Open chat ${input.sessionId} to see how it ended.`
  }
}

/** Marks a failed turn that already reports itself, so one failure is not looked into twice. */
export function turnFailureOwner(
  runtime: { listAutomationRuns(): readonly AutomationRun[] },
  input: { sessionId: string; failed: boolean; delegated: boolean; homeChatId?: string | null }
): { delegationHandled?: true; automationHandled?: true } {
  if (!input.failed) {
    return {}
  }
  if (input.delegated) {
    return { delegationHandled: true }
  }
  // A finished run owns its own chat; in the Home Chat a later turn may be anyone's.
  const ownsChat = input.sessionId !== input.homeChatId
  return runtime
    .listAutomationRuns()
    .some(
      (run) =>
        run.chatSessionId === input.sessionId &&
        (!isFinalAutomationRunStatus(run.status) || (ownsChat && run.status !== 'completed'))
    )
    ? { automationHandled: true }
    : {}
}

export function automationRunErrorText(run: Pick<AutomationRun, 'error'>): string | null {
  return run.error ? sanitizePelagoUserText(run.error) : null
}

/** The owner's language, for the words Pelago adds to a message or a card; English before settings load. */
export function eventWordsLocale(runtime: Pick<OrcaRuntimeService, 'requireStore'>): EventWordsLocale {
  try {
    return resolveBriefingLocale(
      resolveActiveOrgPreambleLocale(runtime.requireStore().getSettings().uiLanguage)
    )
  } catch {
    return 'en'
  }
}
