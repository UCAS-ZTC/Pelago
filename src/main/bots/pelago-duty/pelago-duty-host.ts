// The duty router on the real runtime: the company's records, the employees' chats and the event history.
import { markOutsideWords } from '../../../shared/ztc-bots/pelago-outside-words'
import { DUTY_CALL_SOURCE } from '../../../shared/ztc-events/pelago-duty-message'
import { isRuntimeEmergencyStopped } from '../../automations/emergency-stop/automation-emergency-stop-gate'
import { hasTurnReadExternalContent } from '../../pelago-direct/pelago-direct-turn-external-reads'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { BOT_ORCA_CLI } from '../bot-cli-command'
import { homeChatWakeMessageId } from '../pelago-org/pelago-delegation-wake-guard'
import { sendWorkMessageToBot } from '../pelago-org/pelago-work-message'
import { eventWordsLocale } from '../ztc-events/ztc-event-failure-facts'
import type { ZtcEventsRemote } from '../ztc-events/ztc-events-ops'
import { PelagoDutyRouter } from './pelago-duty-router'

export function createRuntimeDutyRouter(
  runtime: () => OrcaRuntimeService,
  store: () => Pick<ZtcEventsRemote, 'appendDispatch'>,
  notifyChanged: () => void
): PelagoDutyRouter {
  return new PelagoDutyRouter({
    org: () => ({
      bots: runtime().bots.enabled() ? runtime().bots.list() : [],
      departments: runtime().pelagoOrg.listDepartmentsCached()
    }),
    readOutside: (sessionId) => hasTurnReadExternalContent(sessionId),
    isStopped: () => isRuntimeEmergencyStopped(runtime()),
    send: async ({ bot, text, messageId, fromOutside }) => {
      const sent = await sendWorkMessageToBot(runtime(), bot, null, text, {
        source: fromOutside ? markOutsideWords(DUTY_CALL_SOURCE) : DUTY_CALL_SOURCE,
        messageId
      })
      return { ...sent, openedBy: `orca:${homeChatWakeMessageId(messageId)}` }
    },
    record: async (dispatch) => {
      await store().appendDispatch(dispatch)
      notifyChanged()
    },
    locale: () => eventWordsLocale(runtime()),
    cli: BOT_ORCA_CLI
  })
}
