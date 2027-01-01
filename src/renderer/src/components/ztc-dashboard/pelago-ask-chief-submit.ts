// Async submit executor for PelagoAskChiefCapsule (Assign Task delegation or Direct Chat open + send).
import { toast } from 'sonner'
import type { Translate } from '@/i18n/use-translate'
import { openBotHomeTab } from '@/lib/bot-catalog'
import type { Bot } from '../../../../shared/bot-types'
import { stopSendWithoutModel, toastBotSendFailure } from '../bots/bot-send-failure'
import { dispatchPelagoDelegation, type PelagoOrgRpcTarget } from '../pelago-org/pelago-org-client'
import { askChiefStartersInEveryLanguage } from './pelago-ask-chief-starters'
import { deriveAskChiefDirectiveTitle } from './pelago-ask-chief-title'
import {
  readAskChiefDraft,
  writeAskChiefDraft,
  type AskChiefDraftMode
} from './pelago-dashboard-session-storage'

export async function runAskChiefDirectiveSubmit(args: {
  submittedText: string
  submittedMode: AskChiefDraftMode
  draftHostKey: string
  chiefBot: Bot
  chiefLabel: string
  target: PelagoOrgRpcTarget
  t: Translate
  isMounted: () => boolean
  onDispatched: () => Promise<void>
}): Promise<void> {
  const { submittedText, submittedMode, draftHostKey, chiefBot, chiefLabel, target, t, isMounted, onDispatched } = args
  const restoreDraft = (): void => {
    if (submittedMode === 'dispatch' && readAskChiefDraft(draftHostKey).prompt.trim().length === 0) {
      writeAskChiefDraft(draftHostKey, submittedText, submittedMode)
    }
  }
  try {
    if (submittedMode === 'dispatch') {
      // Optimistically clear before RPC so an Idle -> Active remount never reads the stale draft back.
      writeAskChiefDraft(draftHostKey, '', submittedMode)
    }
    if (await stopSendWithoutModel(chiefBot, target)) {
      restoreDraft()
      return
    }
    if (submittedMode === 'dispatch') {
      const title = deriveAskChiefDirectiveTitle(submittedText, askChiefStartersInEveryLanguage(t))
      await dispatchPelagoDelegation(
        {
          toBot: chiefBot.id,
          title: title || t('ztc.home.askChief.defaultTaskTitle', 'Founder directive'),
          body: submittedText
        },
        target
      )
      if (isMounted()) {
        await onDispatched()
      }
      toast.success(
        t('ztc.home.askChief.dispatchSuccess', '{{name}} has the task. You will be told when it is done.', {
          name: chiefBot.name,
          label: chiefLabel
        })
      )
    } else {
      let sentConfirmed = false
      const clearDraftOnSent = (): void => {
        sentConfirmed = true
        writeAskChiefDraft(draftHostKey, '', submittedMode)
      }
      const opened = await openBotHomeTab(chiefBot, {
        send: submittedText,
        ownWords: true,
        onSent: clearDraftOnSent
      })
      if (opened) {
        if (!sentConfirmed) {
          clearDraftOnSent()
        }
      } else if (sentConfirmed) {
        toast.warning(
          t('pelago.home.askChief.sentButOpenFailed', 'Sent to {{name}}, but could not open its chat right now.', {
            name: chiefBot.name
          })
        )
      } else {
        toast.error(
          t('ztc.home.askChief.openChatFailed', 'Could not open {{name}}’s chat right now.', {
            name: chiefBot.name
          })
        )
      }
    }
  } catch (err) {
    restoreDraft()
    toastBotSendFailure(err, chiefBot)
  }
}
