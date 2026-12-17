import { Mic, Square } from 'lucide-react'
import { showDictationDisabledToast } from '@/components/dictation/dictation-toasts'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'

/** The composer's mic: a tap toggles dictation, or in hold mode it records while pressed. */
export function NativeChatDictationButton({
  disabled,
  isDictating,
  isHoldMode,
  onToggle,
  onHoldStart,
  onHoldEnd
}: {
  disabled: boolean
  isDictating: boolean
  isHoldMode: boolean
  onToggle: () => void
  onHoldStart: () => void
  onHoldEnd: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const voiceEnabled = useAppStore((state) => state.settings?.voice?.enabled === true)
  const label = isDictating
    ? t('components.native-chat.composer.stopDictation', 'Stop dictation')
    : t('components.native-chat.composer.startDictation', 'Start dictation')
  const voiceOffDisabled = disabled && !isDictating && !voiceEnabled
  const tooltipLabel = voiceOffDisabled
    ? t('pelago.dictation.enableInVoiceSettings', 'Enable voice dictation in Settings → Voice')
    : label
  const holds = isHoldMode && !disabled
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {/* A disabled button receives no pointer events, so the wrapper carries hover tooltips and guidance click. */}
        <span
          className="inline-flex"
          data-dictation-disabled-voice-off={voiceOffDisabled ? 'true' : undefined}
          onClick={voiceOffDisabled ? () => showDictationDisabledToast() : undefined}
        >
          <Button
            type="button"
            variant={isDictating ? 'secondary' : 'ghost'}
            size="icon-sm"
            aria-label={voiceOffDisabled ? tooltipLabel : label}
            disabled={disabled}
            onClick={isHoldMode ? undefined : onToggle}
            onPointerDown={(event) => {
              if (!holds) {
                return
              }
              event.preventDefault()
              onHoldStart()
            }}
            onPointerUp={() => {
              if (holds) {
                onHoldEnd()
              }
            }}
            onPointerCancel={() => {
              if (holds) {
                onHoldEnd()
              }
            }}
            onPointerLeave={(event) => {
              if (holds && event.buttons === 1) {
                onHoldEnd()
              }
            }}
            className="pointer-coarse:size-11"
          >
            {isDictating ? (
              <Square className="size-3.5 fill-current" />
            ) : (
              <Mic className="size-4" />
            )}
          </Button>
        </span>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {tooltipLabel}
      </TooltipContent>
    </Tooltip>
  )
}
