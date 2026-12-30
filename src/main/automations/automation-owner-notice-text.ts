// What a scheduled task tells its owner outside the window, in the language of this host's screens.
import {
  AUTOMATION_RUN_FAILURE_COPY,
  type AutomationRunFailure
} from '../../shared/automations/history/automation-run-failure-copy'
import { englishTranslate } from '../../shared/i18n/english-translate'
import { getRuntimeDesktopSurface } from '../runtime/construction/runtime-desktop-surface'

function say(key: string, english: string, values: Record<string, string | number>): string {
  const translate = getRuntimeDesktopSurface().translateNotification ?? englishTranslate
  return translate(key, english, values)
}

/** Why a run stopped or was skipped; the run itself keeps the English text and its code. */
export function automationFailureNoticeText(failure: AutomationRunFailure): string {
  return failure.errorCode
    ? say(
        `automations.runFailures.${failure.errorCode}`,
        AUTOMATION_RUN_FAILURE_COPY[failure.errorCode],
        failure.errorParams ?? {}
      )
    : failure.error
}

/** What the owner has to do; words from outside are marked as passed on by the employee. */
export function automationNeedsNoticeText(needs: string, fromExternalTrigger: boolean): string {
  return fromExternalTrigger
    ? say(
        'automations.outcome.externalRelayedNeeds',
        'Employee relayed from external content: {{needs}}',
        { needs }
      )
    : needs
}
