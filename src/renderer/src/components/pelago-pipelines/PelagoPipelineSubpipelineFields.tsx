// Subpipeline card & fields editor with pipeline dropdown picker, inheritWorktree, and inputTemplate mapping.
import { useState } from 'react'
import { Layers, Plus, Trash2 } from 'lucide-react'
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
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoPipelineSubpipelineNode } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoPipelineComposerContext } from './PelagoPipelineAdvancedNodeFields'
import { PelagoPipelineNodeIdEditor } from './PelagoPipelineNodeControls'

const CUSTOM_SELECT_VALUE = '__custom__'
const ITEM_PREFIX = 'item:'

type InputRow = { id: number; key: string; value: string }

function recordToRows(map: Record<string, unknown> | undefined): InputRow[] {
  if (!map) {
    return []
  }
  return Object.entries(map).map(([key, val], idx) => ({
    id: idx + 1,
    key,
    value: typeof val === 'string' ? val : JSON.stringify(val)
  }))
}

function rowsToInputTemplate(rows: readonly InputRow[]): Record<string, string> | undefined {
  const out: Record<string, string> = {}
  for (const row of rows) {
    const key = row.key.trim()
    if (!key) {
      continue
    }
    out[key] = row.value
  }
  return Object.keys(out).length > 0 ? out : undefined
}

export function PelagoPipelineSubpipelineCard({
  node,
  index,
  allNodeIds,
  headerControls,
  composerContext,
  onChange
}: {
  node: PelagoPipelineSubpipelineNode
  index: number
  allNodeIds?: ReadonlySet<string>
  headerControls: React.ReactNode
  composerContext?: PelagoPipelineComposerContext
  onChange: (next: PelagoPipelineSubpipelineNode) => void
}): React.JSX.Element {
  return (
    <div className="@container flex min-w-0 flex-col gap-2 rounded-xl border bg-card p-3 shadow-xs">
      <div className="flex items-center gap-2">
        <Badge variant="outline">
          <span className="font-mono tabular-nums">{index + 1}</span>
        </Badge>
        <Layers className="size-3.5 shrink-0 text-primary" aria-hidden />
        <Input
          variant="name"
          density="compact"
          className="h-7 flex-1"
          value={node.title}
          onChange={(e) => onChange({ ...node, title: e.target.value })}
        />
        {headerControls}
      </div>
      <PelagoPipelineNodeIdEditor
        nodeId={node.id}
        allNodeIds={allNodeIds}
        onRename={(id) => {
          composerContext?.renameNodeKey?.(node.id, id)
          onChange({ ...node, id })
        }}
      />
      <PelagoPipelineSubpipelineFields
        node={node}
        composerContext={composerContext}
        onChange={onChange}
      />
    </div>
  )
}

export function PelagoPipelineSubpipelineFields({
  node,
  composerContext,
  onChange
}: {
  node: PelagoPipelineSubpipelineNode
  composerContext?: PelagoPipelineComposerContext
  onChange: (next: PelagoPipelineSubpipelineNode) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [manualMode, setManualMode] = useState(false)
  const [rows, setRows] = useState<InputRow[]>(() => recordToRows(node.inputTemplate))
  const [nextRowId, setNextRowId] = useState(() => rows.length + 1)
  const candidates = (composerContext?.availablePipelines ?? []).filter(
    (p) => !composerContext?.selfPipelineId || p.pipelineId !== composerContext.selfPipelineId
  )
  const matchedCandidate = candidates.some((p) => p.pipelineId === node.pipelineId)

  const commitRows = (nextRows: InputRow[]) => {
    setRows(nextRows)
    onChange({ ...node, inputTemplate: rowsToInputTemplate(nextRows) })
  }

  return (
    <div className="grid grid-cols-1 gap-2 @md:grid-cols-2">
      <div className="flex flex-col gap-1">
        <span className="text-3xs text-muted-foreground">
          {t('pelago.pipelines.subpipelineIdLabel', 'Target Workflow ID')}
        </span>
        {candidates.length > 0 ? (
          <Select
            value={
              !manualMode && matchedCandidate
                ? `${ITEM_PREFIX}${node.pipelineId}`
                : CUSTOM_SELECT_VALUE
            }
            onValueChange={(val) => {
              if (val === CUSTOM_SELECT_VALUE) {
                setManualMode(true)
                return
              }
              setManualMode(false)
              onChange({ ...node, pipelineId: val.slice(ITEM_PREFIX.length) })
            }}
          >
            <SelectTrigger size="sm" density="compact" className="h-7">
              <SelectValue
                placeholder={t('pelago.pipelines.pickSubpipeline', 'Select existing pipeline...')}
              />
            </SelectTrigger>
            <SelectContent>
              {candidates.map((p) => (
                <SelectItem key={p.pipelineId} value={`${ITEM_PREFIX}${p.pipelineId}`}>
                  {p.name} ({p.pipelineId})
                </SelectItem>
              ))}
              <SelectItem value={CUSTOM_SELECT_VALUE}>
                {t('pelago.pipelines.manualIdOption', 'Custom ID (manual input)')}
              </SelectItem>
            </SelectContent>
          </Select>
        ) : null}
        <Input
          variant="code"
          density="compact"
          value={node.pipelineId}
          placeholder="pipe_..."
          onChange={(e) => {
            setManualMode(false)
            onChange({ ...node, pipelineId: e.target.value })
          }}
        />
      </div>
      <label className="flex flex-col gap-1">
        <span className="text-3xs text-muted-foreground">
          {t('pelago.pipelines.outputKeyLabel', 'Keep the result under a name (optional):')}
        </span>
        <Input
          variant="code"
          density="compact"
          value={node.outputKey ?? ''}
          placeholder="childResult"
          onChange={(e) => onChange({ ...node, outputKey: e.target.value.trim() || undefined })}
        />
      </label>
      <label className="flex items-center gap-2 text-2xs text-foreground @md:col-span-2">
        <Switch
          checked={node.inheritWorktree !== false}
          onCheckedChange={(checked) => onChange({ ...node, inheritWorktree: checked })}
        />
        <span>{t('pelago.pipelines.subpipelineInheritWorktree', 'Use parent workflow workspace')}</span>
      </label>

      <div className="flex flex-col gap-1.5 rounded-md border border-border/70 bg-muted/15 p-2 @md:col-span-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-3xs font-medium text-muted-foreground">
            {t(
              'pelago.pipelines.subpipelineInputTemplateLabel',
              'Child Input Template Mapping (optional)'
            )}
          </span>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={rows.length >= 12}
            onClick={() => {
              const id = nextRowId
              setNextRowId(id + 1)
              commitRows([...rows, { id, key: '', value: '' }])
            }}
          >
            <Plus className="size-3" aria-hidden />
            {t('pelago.pipelines.addInputEntry', 'Add Input')}
          </Button>
        </div>
        {rows.length === 0 ? (
          <p className="text-3xs text-muted-foreground">
            {t(
              'pelago.pipelines.subpipelineInputTemplateEmpty',
              'No overrides mapped. Add key/template pairs (e.g. topic -> {{prev.summary}}) to feed child {{input.*}} variables.'
            )}
          </p>
        ) : (
          <div className="flex flex-col gap-1.5">
            {rows.map((row) => (
              <div
                key={row.id}
                className="grid grid-cols-1 items-center gap-1.5 @lg:grid-cols-[9rem_minmax(0,1fr)_auto]"
              >
                <Input
                  variant="code"
                  density="compact"
                  aria-label={t('pelago.pipelines.subpipelineInputKey', 'Child input key')}
                  value={row.key}
                  placeholder="topic"
                  onChange={(e) =>
                    commitRows(rows.map((r) => (r.id === row.id ? { ...r, key: e.target.value } : r)))
                  }
                />
                <Input
                  variant="code"
                  density="compact"
                  aria-label={t('pelago.pipelines.subpipelineInputValue', 'Child input template')}
                  value={row.value}
                  placeholder="{{prev.summary}}"
                  onChange={(e) =>
                    commitRows(
                      rows.map((r) => (r.id === row.id ? { ...r, value: e.target.value } : r))
                    )
                  }
                />
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label={t('pelago.pipelines.removeInputEntry', 'Remove input entry')}
                  onClick={() => commitRows(rows.filter((r) => r.id !== row.id))}
                >
                  <Trash2 className="size-3" aria-hidden />
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
