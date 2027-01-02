// The fields every tool has in common: its name, who may use it, and the text employees read.
import { useId } from 'react'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import type { ToolFacts } from './tool-facts'
import { ToolScopeField } from './ToolScopeField'

const ROW = 'grid min-w-0 gap-x-2 gap-y-2 @[28rem]/facts:grid-cols-[7rem_minmax(0,1fr)]'

export function ToolFactsFields({
  value,
  departments,
  bots,
  disabled = false,
  onChange
}: {
  value: ToolFacts
  departments: readonly PelagoDepartmentRecord[] | null
  bots: readonly Bot[]
  disabled?: boolean
  onChange: (value: ToolFacts) => void
}): React.JSX.Element {
  const t = useTranslate()
  const id = useId()
  return (
    <div className="@container/facts flex min-w-0 flex-col gap-4 text-sm">
      <div className={ROW}>
        <label htmlFor={`${id}-name`} className="pt-1.5">
          {t('pelago.companyTool.field.name', 'Name')}
        </label>
        <Input
          id={`${id}-name`}
          className="h-8.5"
          maxLength={80}
          disabled={disabled}
          value={value.name}
          onChange={(event) => onChange({ ...value, name: event.target.value })}
        />
      </div>
      <div className={ROW}>
        <span id={`${id}-scope`} className="pt-1.5">
          {t('pelago.tools.scope.label', 'Used by')}
        </span>
        <ToolScopeField
          value={value.forWhom}
          departments={departments}
          bots={bots}
          disabled={disabled}
          labelledBy={`${id}-scope`}
          onChange={(forWhom) => onChange({ ...value, forWhom })}
        />
      </div>
      <div className={ROW}>
        <label htmlFor={`${id}-how`} className="pt-1.5">
          {t('pelago.tools.howToUse', 'Instructions')}
        </label>
        <Textarea
          id={`${id}-how`}
          rows={2}
          maxLength={1_000}
          disabled={disabled}
          className="min-h-16 resize-none"
          value={value.howToUse}
          onChange={(event) => onChange({ ...value, howToUse: event.target.value })}
          placeholder={t('pelago.tools.howToUseHint', 'What employees read before they use it')}
        />
      </div>
    </div>
  )
}
