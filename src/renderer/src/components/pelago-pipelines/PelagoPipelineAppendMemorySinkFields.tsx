// Scoped memory sink fields (`shared` | `department` | `bot`) with live org/bot pickers and inline validation.
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import type { PelagoPipelineStepSink } from '../../../../shared/ztc-bots/pelago-pipeline-contract'

type AppendMemorySink = Extract<PelagoPipelineStepSink, { kind: 'append_memory' }>

export function PelagoPipelineAppendMemorySinkFields({
  sink,
  bots,
  departments,
  departmentsLoading,
  onChange
}: {
  sink: AppendMemorySink
  bots: readonly Bot[]
  departments: readonly PelagoDepartmentRecord[]
  departmentsLoading: boolean
  onChange: (next: AppendMemorySink) => void
}): React.JSX.Element {
  const t = useTranslate()
  const missingDepartment = sink.scope === 'department' && !sink.departmentId?.trim()
  const missingBot = sink.scope === 'bot' && !sink.botId?.trim()

  return (
    <div className="grid grid-cols-1 gap-1.5 @md:grid-cols-[8rem_minmax(0,1fr)]">
      <Select
        value={sink.scope}
        onValueChange={(val) => {
          const scope = val === 'bot' ? 'bot' : val === 'department' ? 'department' : 'shared'
          const { departmentId, botId, ...base } = sink
          onChange({
            ...base,
            scope,
            ...(scope === 'department' && departmentId ? { departmentId } : {}),
            ...(scope === 'bot' && botId ? { botId } : {})
          })
        }}
      >
        <SelectTrigger
          size="sm"
          density="compact"
          data-pelago-sink-memory-scope-select=""
          aria-label={t('pelago.pipelines.sinkMemoryScopeAria', 'Memory scope')}
          className="w-full"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="shared">
            {t('pelago.pipelines.sinkScopeShared', 'Shared Brain')}
          </SelectItem>
          <SelectItem value="department">
            {t('pelago.pipelines.sinkScopeDepartment', 'Department Memory')}
          </SelectItem>
          <SelectItem value="bot">{t('pelago.pipelines.sinkScopeBot', 'Bot Memory')}</SelectItem>
        </SelectContent>
      </Select>

      {sink.scope === 'department' ? (
        <Select
          value={sink.departmentId ?? ''}
          onValueChange={(departmentId) => onChange({ ...sink, departmentId })}
        >
          <SelectTrigger
            size="sm"
            density="compact"
            data-pelago-sink-department-select=""
            aria-label={t('pelago.pipelines.sinkDepartmentAria', 'Target department')}
            aria-invalid={missingDepartment}
            className="w-full"
          >
            <SelectValue
              placeholder={t('pelago.pipelines.sinkPickDepartment', 'Select department...')}
            />
          </SelectTrigger>
          <SelectContent>
            {sink.departmentId && !departments.some((dept) => dept.deptId === sink.departmentId) ? (
              <SelectItem value={sink.departmentId}>{sink.departmentId}</SelectItem>
            ) : null}
            {departments.map((dept) => (
              <SelectItem key={dept.deptId} value={dept.deptId}>
                {dept.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : sink.scope === 'bot' ? (
        <Select value={sink.botId ?? ''} onValueChange={(botId) => onChange({ ...sink, botId })}>
          <SelectTrigger
            size="sm"
            density="compact"
            data-pelago-sink-bot-select=""
            aria-label={t('pelago.pipelines.sinkBotAria', 'Target bot')}
            aria-invalid={missingBot}
            className="w-full"
          >
            <SelectValue placeholder={t('pelago.pipelines.sinkPickBot', 'Select bot...')} />
          </SelectTrigger>
          <SelectContent>
            {sink.botId && !bots.some((bot) => bot.id === sink.botId) ? (
              <SelectItem value={sink.botId}>{sink.botId}</SelectItem>
            ) : null}
            {bots.map((bot) => (
              <SelectItem key={bot.id} value={bot.id}>
                {bot.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : null}

      <Input
        density="compact"
        className={sink.scope !== 'shared' ? '@md:col-span-2' : undefined}
        value={sink.factTemplate}
        placeholder={t('pelago.pipelines.sinkFact', 'Memory fact template ({{prev.summary}})')}
        onChange={(e) => onChange({ ...sink, factTemplate: e.target.value })}
      />

      {missingDepartment ? (
        <p
          role="alert"
          data-pelago-sink-validation-error=""
          className="text-3xs text-destructive @md:col-span-2"
        >
          {departments.length === 0 && !departmentsLoading
            ? t(
                'pelago.pipelines.sinkNoDepartmentsAvailable',
                'No departments exist yet. Create a department in Org first or choose another memory scope.'
              )
            : t(
                'pelago.pipelines.sinkDepartmentRequired',
                'Select a target department before saving this memory sink.'
              )}
        </p>
      ) : missingBot ? (
        <p
          role="alert"
          data-pelago-sink-validation-error=""
          className="text-3xs text-destructive @md:col-span-2"
        >
          {bots.length === 0
            ? t(
                'pelago.pipelines.sinkNoBotsAvailable',
                'No bots are available on this host yet. Hire a bot first or choose another memory scope.'
              )
            : t(
                'pelago.pipelines.sinkBotRequired',
                'Select a target bot before saving this memory sink.'
              )}
        </p>
      ) : null}
    </div>
  )
}
