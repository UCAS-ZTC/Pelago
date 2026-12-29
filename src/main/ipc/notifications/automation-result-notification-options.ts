// Localized title & body builder for desktop and mobile notifications triggered by automation-result notes.
import {
  AUTOMATION_RESULT_NOTIFICATION_BODY_MAX_CHARS,
  clipNotificationBody,
  selectAutomationResultNotificationBody,
  type AutomationResultNotificationPayload
} from '../../../shared/bots/bot-automation-result-notification'

type NotificationTranslator = (key: string, fallback: string) => string

function fillPlaceholders(template: string, values: Record<string, string>): string {
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (placeholder, name: string) =>
    Object.hasOwn(values, name) ? values[name]! : placeholder
  )
}

export function buildAutomationResultNotificationOptions(
  payload: AutomationResultNotificationPayload,
  translate: NotificationTranslator
): { title: string; body: string } {
  const bot = payload.botName.trim()
  const automation = payload.automationName.trim()
  const title =
    bot && automation
      ? fillPlaceholders(
          translate('pelago.notifications.automationResult.title', '{{bot}} · {{automation}}'),
          { bot, automation }
        )
      : bot || automation || translate('pelago.notifications.automationResult.fallbackTitle', 'Scheduled task')

  if (payload.outcome === 'couldNotFinish') {
    const reason = selectAutomationResultNotificationBody(
      payload.result,
      AUTOMATION_RESULT_NOTIFICATION_BODY_MAX_CHARS
    )
    const body = reason
      ? clipNotificationBody(
          fillPlaceholders(
            translate(
              'pelago.notifications.automationResult.couldNotFinishWithReason',
              "Couldn't finish: {{reason}}"
            ),
            { reason }
          ),
          AUTOMATION_RESULT_NOTIFICATION_BODY_MAX_CHARS
        )
      : translate(
          'pelago.notifications.automationResult.couldNotFinish',
          "This task couldn't finish."
        )
    return { title, body }
  }

  const selected = selectAutomationResultNotificationBody(
    payload.result,
    AUTOMATION_RESULT_NOTIFICATION_BODY_MAX_CHARS
  )
  const body =
    selected ||
    translate('pelago.notifications.automationResult.finishedBody', 'New result arrived.')
  return { title, body }
}
