// Collapsible visual Sink editor for SOP Pipeline agent steps (`upsert_card`, `append_memory`, `notify_im`).
import { useMemo, useState } from 'react'
import { ChevronDown, ChevronRight, Plus, Trash2 } from 'lucide-react'
import { usePelagoOrgState } from '@/components/pelago-org/pelago-org-client'
import { useSelectedPelagoHostId } from '@/components/ztc-dashboard/use-pelago-host-selection'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { botHostTarget } from '@/lib/bot-hosts'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import { usePelagoHostDepartments } from '@/pelago-shell/pelago-topbar-context'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'
import type { PelagoPipelineStepSink } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { PelagoPipelineAppendMemorySinkFields } from './PelagoPipelineAppendMemorySinkFields'
import type { PelagoPipelinesRpcTarget } from './pelago-pipelines-client'

function createDefaultSink(
  kind: 'upsert_card' | 'append_memory' | 'notify_im' | 'write_file'
): PelagoPipelineStepSink {
  if (kind === 'upsert_card') {
    return {
      kind: 'upsert_card',
      cardId: 'sop-card',
      shared: true,
      titleTemplate: 'SOP Output · {{input.topic}}',
      statusTemplate: 'ok',
      markdownTemplate: '{{prev.summary}}',
      attachEvidence: true
    }
  }
  if (kind === 'append_memory') {
    return {
      kind: 'append_memory',
      scope: 'shared',
      factTemplate: '{{prev.summary}}',
      linkArtifact: true
    }
  }
  if (kind === 'write_file') {
    return {
      kind: 'write_file',
      pathTemplate: 'reports/sop-output.md',
      contentTemplate: '{{prev.summary}}',
      mode: 'overwrite'
    }
  }
  return {
    kind: 'notify_im',
    titleTemplate: 'SOP Update',
    messageTemplate: '{{prev.summary}}',
    severity: 'info'
  }
}

const sinkStableKeys = new WeakMap<PelagoPipelineStepSink, string>()
let nextSinkKeySeq = 1

function getStableSinkKey(sink: PelagoPipelineStepSink): string {
  const existing = sinkStableKeys.get(sink)
  if (existing) {
    return existing
  }
  const key = `sink_${nextSinkKeySeq++}`
  sinkStableKeys.set(sink, key)
  return key
}

export function PelagoPipelineSinksEditor({
  sinks,
  onChange,
  target: targetProp,
  bots: botsProp,
  departments: departmentsProp
}: {
  sinks: readonly PelagoPipelineStepSink[]
  onChange: (next: PelagoPipelineStepSink[]) => void
  target?: PelagoPipelinesRpcTarget
  bots?: readonly Bot[]
  departments?: readonly PelagoDepartmentRecord[]
}): React.JSX.Element {
  const t = useTranslate()
  const [expanded, setExpanded] = useState(sinks.length > 0)
  const selectedHostId = useSelectedPelagoHostId()
  const hostId = targetProp ? getRuntimeTargetHostId(targetProp) : selectedHostId
  const target = useMemo(() => targetProp ?? botHostTarget(hostId), [hostId, targetProp])
  const needsDepartments =
    departmentsProp === undefined &&
    sinks.some((sink) => sink.kind === 'append_memory' && sink.scope === 'department')
  const needsBots =
    botsProp === undefined &&
    sinks.some((sink) => sink.kind === 'append_memory' && sink.scope === 'bot')
  const allBots = useBots(needsBots)
  const hostBots = useMemo(
    () => allBots.filter((bot) => bot.hostId === hostId && Boolean(bot.id)),
    [allBots, hostId]
  )
  const bots = botsProp ?? hostBots
  const contextDepartments = usePelagoHostDepartments(hostId)
  const orgState = usePelagoOrgState({ hostId, target, enabled: needsDepartments })
  const departments = useMemo(
    () =>
      (departmentsProp ?? orgState.state?.departments ?? contextDepartments).filter((dept) =>
        Boolean(dept.deptId)
      ),
    [contextDepartments, departmentsProp, orgState.state?.departments]
  )
  const rows = sinks.map((sink, idx) => ({ sink, idx, rowKey: getStableSinkKey(sink) }))

  const updateAt = (index: number, nextSink: PelagoPipelineStepSink) => {
    const prevSink = sinks[index]
    if (prevSink) {
      sinkStableKeys.set(nextSink, getStableSinkKey(prevSink))
    }
    onChange(sinks.map((s, i) => (i === index ? nextSink : s)))
  }

  const removeAt = (index: number) => {
    onChange(sinks.filter((_, i) => i !== index))
  }

  const addSink = (kind: 'upsert_card' | 'append_memory' | 'notify_im' | 'write_file') => {
    setExpanded(true)
    onChange([...sinks, createDefaultSink(kind)])
  }

  return (
    <div className="rounded-lg border border-border/70 bg-muted/15 p-2">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex items-center gap-1 text-3xs font-medium text-muted-foreground hover:text-foreground"
        >
          {expanded ? (
            <ChevronDown className="size-3" aria-hidden />
          ) : (
            <ChevronRight className="size-3" aria-hidden />
          )}
          <span>{t('pelago.pipelines.sinksTitle', 'Output Sinks')}</span>
          {sinks.length > 0 ? (
            <Badge variant="outline">
              <span className="font-mono tabular-nums">{sinks.length}</span>
            </Badge>
          ) : null}
        </button>
        <div className="flex flex-wrap items-center gap-1">
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={() => addSink('upsert_card')}
            disabled={sinks.length >= 6}
          >
            <Plus className="size-3" aria-hidden />
            {t('pelago.pipelines.sinkAddCard', 'Card')}
          </Button>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={() => addSink('append_memory')}
            disabled={sinks.length >= 6}
          >
            <Plus className="size-3" aria-hidden />
            {t('pelago.pipelines.sinkAddMemory', 'Memory')}
          </Button>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={() => addSink('notify_im')}
            disabled={sinks.length >= 6}
          >
            <Plus className="size-3" aria-hidden />
            {t('pelago.pipelines.sinkAddIm', 'IM')}
          </Button>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={() => addSink('write_file')}
            disabled={sinks.length >= 6}
          >
            <Plus className="size-3" aria-hidden />
            {t('pelago.pipelines.sinkAddFile', 'File')}
          </Button>
        </div>
      </div>

      {expanded && rows.length > 0 ? (
        <div className="mt-2 space-y-2">
          {rows.map(({ sink, idx, rowKey }) => (
            <div
              key={rowKey}
              className="space-y-1.5 rounded-md border border-border/70 bg-background p-2"
            >
              <div className="flex items-center justify-between gap-2">
                <Badge variant="secondary">{sink.kind}</Badge>
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label={t('pelago.pipelines.sinkRemove', 'Remove sink')}
                  onClick={() => removeAt(idx)}
                >
                  <Trash2 className="size-3" />
                </Button>
              </div>

              {sink.kind === 'upsert_card' ? (
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  <Input
                    variant="code"
                    density="compact"
                    value={sink.cardId}
                    placeholder="card-id"
                    onChange={(e) => updateAt(idx, { ...sink, cardId: e.target.value })}
                  />
                  <Input
                    density="compact"
                    value={sink.titleTemplate}
                    placeholder={t('pelago.pipelines.sinkCardTitle', 'Card title template')}
                    onChange={(e) => updateAt(idx, { ...sink, titleTemplate: e.target.value })}
                  />
                  <Input
                    density="compact"
                    className="sm:col-span-2"
                    value={sink.markdownTemplate}
                    placeholder={t(
                      'pelago.pipelines.sinkMarkdown',
                      'Markdown body ({{prev.summary}})'
                    )}
                    onChange={(e) => updateAt(idx, { ...sink, markdownTemplate: e.target.value })}
                  />
                </div>
              ) : sink.kind === 'append_memory' ? (
                <PelagoPipelineAppendMemorySinkFields
                  sink={sink}
                  bots={bots}
                  departments={departments}
                  departmentsLoading={orgState.loading}
                  onChange={(nextSink) => updateAt(idx, nextSink)}
                />
              ) : sink.kind === 'notify_im' ? (
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-[8rem_minmax(0,1fr)]">
                  <Select
                    value={sink.severity ?? 'info'}
                    onValueChange={(val) =>
                      updateAt(idx, {
                        ...sink,
                        severity:
                          val === 'critical' ? 'critical' : val === 'warning' ? 'warning' : 'info'
                      })
                    }
                  >
                    <SelectTrigger size="sm" density="compact" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="info">info</SelectItem>
                      <SelectItem value="warning">warning</SelectItem>
                      <SelectItem value="critical">critical</SelectItem>
                    </SelectContent>
                  </Select>
                  <Input
                    density="compact"
                    aria-label={t('pelago.pipelines.sinkImTitle', 'IM title template')}
                    value={sink.titleTemplate ?? ''}
                    placeholder={t('pelago.pipelines.sinkImTitle', 'IM title template (optional)')}
                    onChange={(e) =>
                      updateAt(idx, {
                        ...sink,
                        titleTemplate: e.target.value || undefined
                      })
                    }
                  />
                  <Input
                    density="compact"
                    className="sm:col-span-2"
                    value={sink.messageTemplate}
                    placeholder={t(
                      'pelago.pipelines.sinkImMessage',
                      'IM message ({{prev.summary}})'
                    )}
                    onChange={(e) => updateAt(idx, { ...sink, messageTemplate: e.target.value })}
                  />
                  <div className="flex flex-wrap items-center gap-1.5 sm:col-span-2">
                    <span className="text-3xs text-muted-foreground">
                      {t('pelago.pipelines.sinkImChannels', 'Channels:')}
                    </span>
                    {(['feishu', 'telegram'] as const).map((channel) => {
                      const active = sink.channels?.includes(channel) === true
                      return (
                        <Button
                          key={channel}
                          type="button"
                          size="xs"
                          variant={active ? 'secondary' : 'outline'}
                          aria-pressed={active}
                          onClick={() => {
                            const current = sink.channels ?? []
                            const next = active
                              ? current.filter((c) => c !== channel)
                              : [...current, channel]
                            updateAt(idx, {
                              ...sink,
                              channels: next.length > 0 ? next : undefined
                            })
                          }}
                        >
                          {channel === 'feishu' ? 'Feishu' : 'Telegram'}
                        </Button>
                      )
                    })}
                    <span className="text-3xs text-muted-foreground">
                      {!sink.channels || sink.channels.length === 0
                        ? t('pelago.pipelines.sinkImAllChannels', '(All paired channels)')
                        : ''}
                    </span>
                  </div>
                </div>
              ) : sink.kind === 'write_file' ? (
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-[8rem_minmax(0,1fr)]">
                  <Select
                    value={sink.mode ?? 'overwrite'}
                    onValueChange={(val) =>
                      updateAt(idx, {
                        ...sink,
                        mode: val === 'append' ? 'append' : 'overwrite'
                      })
                    }
                  >
                    <SelectTrigger size="sm" density="compact" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="overwrite">
                        {t('pelago.pipelines.sinkFileOverwrite', 'Overwrite')}
                      </SelectItem>
                      <SelectItem value="append">
                        {t('pelago.pipelines.sinkFileAppend', 'Append')}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                  <Input
                    variant="code"
                    density="compact"
                    value={sink.pathTemplate}
                    placeholder="reports/output.md"
                    onChange={(e) => updateAt(idx, { ...sink, pathTemplate: e.target.value })}
                  />
                  <Input
                    density="compact"
                    className="sm:col-span-2"
                    value={sink.contentTemplate}
                    placeholder={t(
                      'pelago.pipelines.sinkFileContent',
                      'File content template ({{prev.summary}})'
                    )}
                    onChange={(e) => updateAt(idx, { ...sink, contentTemplate: e.target.value })}
                  />
                  <p className="text-3xs text-muted-foreground sm:col-span-2">
                    {t(
                      'pelago.pipelines.sinkFileWorkspaceHint',
                      'Writes relative to the selected run workspace. When no workspace is chosen, files are saved under _shared/exports/.'
                    )}
                  </p>
                </div>
              ) : (
                <p className="text-3xs text-muted-foreground">
                  {t(
                    'pelago.pipelines.sinkPatchPreserved',
                    'Chart series patch sink preserved ({{card}} · {{series}}).',
                    { card: sink.cardId, series: sink.seriesId }
                  )}
                </p>
              )}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  )
}
