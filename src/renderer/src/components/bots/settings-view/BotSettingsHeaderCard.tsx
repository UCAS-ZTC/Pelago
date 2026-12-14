// Top identity card in a bot's settings view (avatar, inline name edit, optional cloud share button).
import { useContext } from 'react'
import { Share2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../../shared/bot-types'
import type { BotUpdateParams } from '../../../../../shared/rpc-contract/bots-params'
import { useBotPictureSetting } from '../../settings/bots/use-bot-picture-setting'
import { BotNameInlineEdit } from '../BotNameInlineEdit'
import { BotPictureButton } from '../BotPictureButton'
import { BotSharedFromLine } from './BotSharedFromLine'
import { SettingsControlsOffContext } from './BotSettingsRows'

type Update = (updates: BotUpdateParams['updates']) => Promise<Bot | null>

export function BotSettingsHeaderCard({
  bot,
  update,
  cloudCompatEnabled,
  onShare
}: {
  bot: Bot
  update: Update
  cloudCompatEnabled: boolean
  onShare: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const controlsOff = useContext(SettingsControlsOffContext)
  const shareLabel = t('bots.settingsView.shareAction', 'Share')
  const picture = useBotPictureSetting(bot, update)
  return (
    <div className="rounded-[10px] bg-foreground/[0.035] p-3">
      <div className="flex min-w-0 items-center gap-2.5">
        <fieldset disabled={controlsOff} className="contents">
          <BotPictureButton
            bot={bot}
            picture={picture}
            avatarClassName="size-8 rounded-lg text-sm"
            className="rounded-lg"
          />
        </fieldset>
        <div className="min-w-0 flex-1">
          <fieldset disabled={controlsOff} className="contents">
            <BotNameInlineEdit
              bot={bot}
              update={update}
              className="text-sm font-semibold leading-5"
            />
          </fieldset>
          {cloudCompatEnabled ? <BotSharedFromLine bot={bot} /> : null}
        </div>
        {cloudCompatEnabled ? (
          <div data-slot="bot-settings-actions" className="flex shrink-0 items-center gap-0.5">
            <Tooltip>
              {/* The span keeps the tooltip on hover while the button is off (its host is offline). */}
              <TooltipTrigger asChild>
                <span className="inline-flex">
                  <Button
                    variant="muted-field-icon"
                    size="icon-sm"
                    className="size-7"
                    aria-label={shareLabel}
                    disabled={controlsOff}
                    onClick={onShare}
                  >
                    <Share2 className="size-3.5" />
                  </Button>
                </span>
              </TooltipTrigger>
              <TooltipContent side="bottom">{shareLabel}</TooltipContent>
            </Tooltip>
          </div>
        ) : null}
      </div>
    </div>
  )
}
