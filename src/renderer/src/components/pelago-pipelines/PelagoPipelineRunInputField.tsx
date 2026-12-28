// Individual `{{input.*}}` runtime field control for PelagoPipelineRunInputDialog.
import { FolderOpen } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import type { PelagoPipelineInputVarSpec } from '../../../../shared/ztc-bots/pelago-pipeline-input-vars'

/** Everyday names for the inputs of the ready-made pipelines; any other input keeps its own name. */
function inputLabel(t: Translate, key: string): string {
  switch (key) {
    case 'topic':
      return t('pelago.pipelines.inputLabels.topic', 'Topic')
    case 'sourceText':
      return t('pelago.pipelines.inputLabels.sourceText', 'Source text')
    case 'filePath':
      return t('pelago.pipelines.inputLabels.filePath', 'File')
    case 'sourceFile':
      return t('pelago.pipelines.inputLabels.sourceFile', 'File')
    case 'task':
      return t('pelago.pipelines.inputLabels.task', 'Task')
    case 'testCommand':
      return t('pelago.pipelines.inputLabels.testCommand', 'Test command')
    case 'channelA':
      return t('pelago.pipelines.inputLabels.channelA', 'What the first employee looks up')
    case 'channelB':
      return t('pelago.pipelines.inputLabels.channelB', 'What the second employee looks up')
    case 'context':
      return t('pelago.pipelines.inputLabels.context', 'Extra notes')
    default:
      return key
  }
}

export function PelagoPipelineRunInputField({
  spec,
  value,
  disabled,
  canBrowseLocal,
  onChange,
  onBrowse
}: {
  spec: PelagoPipelineInputVarSpec
  value: string
  disabled: boolean
  canBrowseLocal: boolean
  onChange: (value: string) => void
  onBrowse: (key: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const label = inputLabel(t, spec.key)

  return (
    <div className="flex shrink-0 flex-col gap-1">
      <div className="flex items-center justify-between gap-2">
        <span className="text-2xs font-medium text-foreground" title={`{{input.${spec.key}}}`}>
          {label}
        </span>
        <Badge variant="outline">
          <span>
            {spec.kind === 'filePath'
              ? t('pelago.pipelines.inputKindFile', 'File')
              : spec.kind === 'multiline'
                ? t('pelago.pipelines.inputKindText', 'Long text')
                : t('pelago.pipelines.inputKindValue', 'Text')}
          </span>
        </Badge>
      </div>
      {spec.kind === 'multiline' ? (
        <Textarea
          rows={3}
          disabled={disabled}
          value={value}
          placeholder={t('pelago.pipelines.inputValuePlaceholder', 'Enter {{key}}…', {
            key: label
          })}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : spec.kind === 'filePath' ? (
        <div className="flex items-center gap-1.5">
          <Input
            variant="code"
            density="compact"
            disabled={disabled}
            className="min-w-0 flex-1"
            value={value}
            placeholder={t(
              'pelago.pipelines.inputFilePlaceholder',
              'Click Browse to choose a file, or type its path'
            )}
            onChange={(e) => onChange(e.target.value)}
          />
          {canBrowseLocal ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              className="shrink-0"
              disabled={disabled}
              onClick={() => onBrowse(spec.key)}
            >
              <FolderOpen className="size-3" aria-hidden />
              {t('pelago.pipelines.browseFile', 'Browse')}
            </Button>
          ) : null}
        </div>
      ) : (
        <Input
          density="compact"
          disabled={disabled}
          value={value}
          placeholder={t('pelago.pipelines.inputValuePlaceholder', 'Enter {{key}}…', {
            key: label
          })}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </div>
  )
}
