// How an employee works on a step: as usual with its tools, or writing only.
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import {
  PELAGO_PIPELINE_STEP_MODES,
  type PelagoPipelineStepExecutionMode
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'

function parseMode(raw: string): PelagoPipelineStepExecutionMode {
  return PELAGO_PIPELINE_STEP_MODES.find((mode) => mode === raw) ?? 'auto'
}

export function PelagoPipelineStepModeField({
  mode,
  onChange
}: {
  mode: PelagoPipelineStepExecutionMode
  onChange: (mode: PelagoPipelineStepExecutionMode) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex flex-col gap-1">
      <Select value={mode} onValueChange={(value) => onChange(parseMode(value))}>
        <SelectTrigger
          size="sm"
          density="compact"
          className="w-full"
          aria-label={t('pelago.pipelines.execLabel', 'How the employee works on it')}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="auto">
            {t('pelago.pipelines.execAuto', 'Works as usual, may use tools')}
          </SelectItem>
          <SelectItem value="direct_http">
            {t('pelago.pipelines.execDirectHttp', 'Only writes, no tools')}
          </SelectItem>
          <SelectItem value="delegation">
            {t('pelago.pipelines.execDelegation', 'As a separate task, may use tools')}
          </SelectItem>
          <SelectItem value="headless">
            {t('pelago.pipelines.execHeadless', 'In the background, may use tools')}
          </SelectItem>
        </SelectContent>
      </Select>
      <p className="text-3xs text-muted-foreground">
        {mode === 'direct_http'
          ? t(
              'pelago.pipelines.execDirectHttpHint',
              'For writing or judging text that is already there. It cannot look anything up or save files.'
            )
          : t(
              'pelago.pipelines.execAutoHint',
              'The employee works on this step as in a chat: looks things up, opens files, uses its tools.'
            )}
      </p>
    </div>
  )
}
