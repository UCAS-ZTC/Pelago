// Rebinding selector card & capability notices for single-blueprint import.
import { AlertTriangle, ShieldAlert } from 'lucide-react'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import type {
  PelagoBlueprintMemorySinkBinding,
  PelagoBlueprintUnboundMemorySink,
  PelagoPipelineBlueprintParseResult
} from '../../../../shared/ztc-bots/pelago-pipeline-blueprint-export'

type ParsedOkBlueprint = Extract<PelagoPipelineBlueprintParseResult, { ok: true }>

export function PelagoPipelineBlueprintCapabilityCard({
  parsed
}: {
  parsed: ParsedOkBlueprint
}): React.JSX.Element | null {
  const t = useTranslate()
  const notices: string[] = []
  if (parsed.hasRemoteAgent) {
    notices.push(
      t('pelago.pipelines.importCapabilityRemote', 'Calls external A2A peer(s): {{ids}}', {
        ids: parsed.remotePeerIds.join(', ')
      })
    )
  }
  if (parsed.hasSubpipeline) {
    notices.push(
      t('pelago.pipelines.importCapabilitySubpipeline', 'Invokes local sub-workflow(s): {{ids}}', {
        ids: parsed.subpipelineIds.join(', ')
      })
    )
  }
  if (parsed.hasSharedSink) {
    notices.push(
      t(
        'pelago.pipelines.importCapabilitySharedSink',
        'Writes to the shared memory or global Live Cards.'
      )
    )
  }
  if (parsed.hasWriteFileSink) {
    notices.push(
      t(
        'pelago.pipelines.importCapabilityWriteFileSink',
        'Writes files into your workspace or shared exports folder (write_file sink).'
      )
    )
  }
  if (parsed.hasImSink) {
    notices.push(
      t(
        'pelago.pipelines.importCapabilityImSink',
        'Sends outbound IM notifications (Feishu / Telegram).'
      )
    )
  }
  if (parsed.concreteBotTargets.length > 0) {
    notices.push(
      t(
        'pelago.pipelines.importCapabilityConcreteBots',
        'References host-specific bot target(s): {{ids}}',
        { ids: parsed.concreteBotTargets.join(', ') }
      )
    )
  }
  if (notices.length === 0) {
    return null
  }
  return (
    <div className="flex flex-col gap-1 rounded-md border border-border/80 bg-background/70 p-2 text-3xs text-foreground">
      <div className="flex items-center gap-1.5 font-medium">
        <ShieldAlert className="size-3.5 shrink-0 text-primary" aria-hidden />
        <span>{t('pelago.pipelines.importCapabilitiesTitle', 'Privileged Capabilities')}</span>
      </div>
      <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
        {notices.map((notice) => (
          <li key={notice}>{notice}</li>
        ))}
      </ul>
    </div>
  )
}

const SHARED_FALLBACK_VALUE = 'shared'
const DEPT_PREFIX = 'dept:'
const BOT_PREFIX = 'bot:'

function encodeBinding(binding: PelagoBlueprintMemorySinkBinding | undefined): string {
  if (!binding || binding.scope === 'shared') {
    return SHARED_FALLBACK_VALUE
  }
  return binding.scope === 'department'
    ? `${DEPT_PREFIX}${binding.departmentId}`
    : `${BOT_PREFIX}${binding.botId}`
}

function decodeBinding(raw: string): PelagoBlueprintMemorySinkBinding {
  if (raw.startsWith(DEPT_PREFIX)) {
    return { scope: 'department', departmentId: raw.slice(DEPT_PREFIX.length) }
  }
  if (raw.startsWith(BOT_PREFIX)) {
    return { scope: 'bot', botId: raw.slice(BOT_PREFIX.length) }
  }
  return { scope: 'shared' }
}

function labelMemoryScope(
  scope: PelagoBlueprintUnboundMemorySink['scope'] | 'shared',
  t: Translate
): string {
  switch (scope) {
    case 'department':
      return t('pelago.pipelines.memoryScopeDepartment', 'Department')
    case 'bot':
      return t('pelago.pipelines.memoryScopeBot', 'Employee')
    default:
      return t('pelago.pipelines.memoryScopeShared', 'Shared memory')
  }
}

export function PelagoPipelineBlueprintMemoryRebindCard({
  sinks,
  bindings,
  departments,
  bots,
  onChangeBinding
}: {
  sinks: readonly PelagoBlueprintUnboundMemorySink[]
  bindings: Readonly<Record<string, PelagoBlueprintMemorySinkBinding>>
  departments: readonly PelagoDepartmentRecord[]
  bots: readonly Bot[]
  onChangeBinding: (key: string, next: PelagoBlueprintMemorySinkBinding) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  if (sinks.length === 0) {
    return null
  }
  return (
    <div
      role="status"
      className="flex flex-col gap-2 rounded-md border border-status-warning-border bg-status-warning-background p-2.5 text-3xs text-foreground"
    >
      <div className="flex items-start gap-2">
        <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-status-warning" aria-hidden />
        <span>
          {t(
            'pelago.pipelines.importMemoryRebindNotice',
            'Host-specific department/bot IDs were stripped from {{n}} append_memory sink(s). Rebind each target below or keep the shared memory fallback so runs do not fail.',
            { n: sinks.length }
          )}
        </span>
      </div>
      <div className="flex flex-col gap-1.5">
        {sinks.map((item) => {
          const val = encodeBinding(bindings[item.key])
          return (
            <div
              key={item.key}
              className="flex flex-col gap-1 rounded border border-border/70 bg-background/85 p-2 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0">
                <div className="truncate font-medium text-foreground">
                  {item.nodeTitle}{' '}
                  <span className="text-muted-foreground">({labelMemoryScope(item.scope, t)})</span>
                </div>
                <div className="truncate font-mono text-muted-foreground">{item.factPreview}</div>
              </div>
              <Select
                value={val}
                onValueChange={(next) => onChangeBinding(item.key, decodeBinding(next))}
              >
                <SelectTrigger
                  size="sm"
                  density="compact"
                  className="h-7 w-full shrink-0 sm:w-52"
                  aria-label={t(
                    'pelago.pipelines.importMemoryTargetSelect',
                    'Memory target for {{title}}',
                    { title: item.nodeTitle }
                  )}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={SHARED_FALLBACK_VALUE}>
                    {t('pelago.pipelines.importMemoryFallbackShared', 'Shared memory (fallback)')}
                  </SelectItem>
                  {departments.map((dept) => (
                    <SelectItem key={dept.deptId} value={`${DEPT_PREFIX}${dept.deptId}`}>
                      {t('pelago.pipelines.importMemoryDeptOption', 'Department: {{name}}', {
                        name: dept.name
                      })}
                    </SelectItem>
                  ))}
                  {bots.map((bot) => (
                    <SelectItem key={bot.id} value={`${BOT_PREFIX}${bot.id}`}>
                      {t('pelago.pipelines.importMemoryBotOption', 'Bot: {{name}}', {
                        name: bot.name
                      })}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )
        })}
      </div>
    </div>
  )
}
