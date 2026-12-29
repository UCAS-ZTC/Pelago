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
import { MoreSettings } from '../automations/MoreSettings'
import { PelagoPipelineAppendMemorySinkFields } from './PelagoPipelineAppendMemorySinkFields'
import {
  createDefaultPipelineSink,
  pelagoSinkKindLabel,
  type PelagoCreatableSinkKind
} from './pelago-pipeline-sink-helpers'
import type { PelagoPipelinesRpcTarget } from './pelago-pipelines-client'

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

function Field({ label, children }: { label: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-3xs text-muted-foreground @md:col-span-2">
      <span>{label}</span>
      {children}
    </label>
  )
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

  const addSink = (kind: PelagoCreatableSinkKind) => {
    setExpanded(true)
    onChange([...sinks, createDefaultPipelineSink(kind)])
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
          <span>{t('pelago.pipelines.sinksTitle', 'When the step is done')}</span>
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
            {t('pelago.pipelines.sinkAddCard', 'Card on Home')}
          </Button>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={() => addSink('append_memory')}
            disabled={sinks.length >= 6}
          >
            <Plus className="size-3" aria-hidden />
            {t('pelago.pipelines.sinkAddMemory', 'Remember it')}
          </Button>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={() => addSink('notify_im')}
            disabled={sinks.length >= 6}
          >
            <Plus className="size-3" aria-hidden />
            {t('pelago.pipelines.sinkAddIm', 'Message me')}
          </Button>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={() => addSink('write_file')}
            disabled={sinks.length >= 6}
          >
            <Plus className="size-3" aria-hidden />
            {t('pelago.pipelines.sinkAddFile', 'Save as a file')}
          </Button>
        </div>
      </div>

      {expanded && rows.length > 0 ? (
        <div className="mt-2 space-y-2">
          {rows.map(({ sink, idx, rowKey }) => (
            <div
              key={rowKey}
              className="@container space-y-1.5 rounded-md border border-border/70 bg-background p-2"
            >
              <div className="flex items-center justify-between gap-2">
                <Badge variant="secondary">{pelagoSinkKindLabel(sink.kind, t)}</Badge>
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label={t('pelago.pipelines.sinkRemove', 'Remove')}
                  onClick={() => removeAt(idx)}
                >
                  <Trash2 className="size-3" />
                </Button>
              </div>

              {sink.kind === 'upsert_card' ? (
                <div className="grid grid-cols-1 gap-1.5 @md:grid-cols-2">
                  <Field label={t('pelago.pipelines.sinkCardTitle', 'Title')}>
                    <Input
                      density="compact"
                      value={sink.titleTemplate}
                      onChange={(e) => updateAt(idx, { ...sink, titleTemplate: e.target.value })}
                    />
                  </Field>
                  <Field label={t('pelago.pipelines.sinkMarkdown', 'Text')}>
                    <Input
                      density="compact"
                      value={sink.markdownTemplate}
                      onChange={(e) => updateAt(idx, { ...sink, markdownTemplate: e.target.value })}
                    />
                  </Field>
                  <MoreSettings>
                    <Field
                      label={t(
                        'pelago.pipelines.sinkCardId',
                        'Card number (results with the same number share one card)'
                      )}
                    >
                      <Input
                        variant="code"
                        density="compact"
                        value={sink.cardId}
                        onChange={(e) => updateAt(idx, { ...sink, cardId: e.target.value })}
                      />
                    </Field>
                  </MoreSettings>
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
                <div className="grid grid-cols-1 gap-1.5 @md:grid-cols-[8rem_minmax(0,1fr)]">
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
                      <SelectItem value="info">
                        {t('ztc.events.editor.route.imSeverityInfo', 'Info (blue)')}
                      </SelectItem>
                      <SelectItem value="warning">
                        {t('ztc.events.editor.route.imSeverityWarning', 'Warning (orange)')}
                      </SelectItem>
                      <SelectItem value="critical">
                        {t('ztc.events.editor.route.imSeverityCritical', 'Critical (red)')}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                  <Input
                    density="compact"
                    aria-label={t('pelago.pipelines.sinkImTitle', 'Title')}
                    value={sink.titleTemplate ?? ''}
                    placeholder={t('pelago.pipelines.sinkImTitle', 'Title')}
                    onChange={(e) =>
                      updateAt(idx, {
                        ...sink,
                        titleTemplate: e.target.value || undefined
                      })
                    }
                  />
                  <Field label={t('pelago.pipelines.sinkImMessage', 'Message')}>
                    <Input
                      density="compact"
                      value={sink.messageTemplate}
                      onChange={(e) => updateAt(idx, { ...sink, messageTemplate: e.target.value })}
                    />
                  </Field>
                  <div className="flex flex-wrap items-center gap-1.5 @md:col-span-2">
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
                          {channel === 'feishu'
                            ? t('pelago.imBridge.channelFeishu', 'Feishu')
                            : t('pelago.imBridge.channelTelegram', 'Telegram')}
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
                <div className="grid grid-cols-1 gap-1.5 @md:grid-cols-[8rem_minmax(0,1fr)]">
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
                    aria-label={t('pelago.pipelines.sinkFilePath', 'Folder and file name')}
                    onChange={(e) => updateAt(idx, { ...sink, pathTemplate: e.target.value })}
                  />
                  <Field
                    label={t('pelago.pipelines.sinkFileContent', 'Text of the file')}
                  >
                    <Input
                      density="compact"
                      value={sink.contentTemplate}
                      onChange={(e) => updateAt(idx, { ...sink, contentTemplate: e.target.value })}
                    />
                  </Field>
                  <p className="text-3xs text-muted-foreground @md:col-span-2">
                    {t(
                      'pelago.pipelines.sinkFileWorkspaceHint',
                      'The folder is inside the project this workflow runs in. Without a project it is inside the shared results folder.'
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
          <p className="text-3xs text-muted-foreground">
            {t(
              'pelago.pipelines.sinkTokenHint',
              '{{prev.summary}} is the result of this step, {{pipeline.name}} is the name of this workflow.'
            )}
          </p>
        </div>
      ) : null}
    </div>
  )
}
