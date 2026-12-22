// Runtime Input Dialog for SOP Pipelines referencing `{{input.*}}` variables (supports local OS file picker & defaultState prefill).
import { useRef, useState } from 'react'
import { FolderOpen, Loader2, Play } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { PelagoPipelineDefinition } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  buildPipelineRunInputRecord,
  extractPipelineInputVariables
} from '../../../../shared/ztc-bots/pelago-pipeline-input-vars'
import {
  SHARED_EXPORTS_WORKTREE_VALUE,
  usePelagoPipelineWorkspaceOptions,
  type PelagoPipelineWorkspaceOption
} from './use-pelago-pipeline-actions'

export function PelagoPipelineWorkspaceSelect({
  value,
  options,
  onChange,
  defaultOptionLabel,
  disabled
}: {
  value: string
  options: readonly PelagoPipelineWorkspaceOption[]
  onChange: (next: string) => void
  defaultOptionLabel?: string
  disabled?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const hasUnknownValue =
    value !== SHARED_EXPORTS_WORKTREE_VALUE && !options.some((opt) => opt.id === value)
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger
        size="sm"
        density="compact"
        className="w-full min-w-0 overflow-hidden *:data-[slot=select-value]:min-w-0 *:data-[slot=select-value]:overflow-hidden"
        aria-label={t('pelago.pipelines.runWorkspaceLabel', 'Target Workspace (optional)')}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={SHARED_EXPORTS_WORKTREE_VALUE}>
          {defaultOptionLabel ??
            t(
              'pelago.pipelines.runWorkspaceSharedExports',
              'Shared exports folder (_shared/exports/)'
            )}
        </SelectItem>
        {hasUnknownValue ? <SelectItem value={value}>{value}</SelectItem> : null}
        {options.map((opt) => (
          <SelectItem key={opt.id} value={opt.id}>
            {opt.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

function getLocalFilePathBridge(): ((file: File) => string) | null {
  const api = (window as unknown as { api?: { fs?: { getPathForFile?: (file: File) => string } } })
    .api
  return typeof api?.fs?.getPathForFile === 'function' ? api.fs.getPathForFile : null
}

function resolveLocalPickedPath(file: File): string {
  const getter = getLocalFilePathBridge()
  if (!getter) {
    return ''
  }
  try {
    return getter(file) || ''
  } catch {
    return ''
  }
}

export function PelagoPipelineRunInputDialog({
  pipeline,
  hostId,
  initialWorktreeId,
  offline,
  busy,
  onClose,
  onRun
}: {
  pipeline: PelagoPipelineDefinition | null
  hostId: ExecutionHostId
  initialWorktreeId?: string | null
  offline: boolean
  busy: boolean
  onClose: () => void
  onRun: (
    pipeline: PelagoPipelineDefinition,
    input: Record<string, unknown>,
    worktreeId?: string | null
  ) => Promise<boolean>
}): React.JSX.Element {
  const t = useTranslate()
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const activeFileKeyRef = useRef<string | null>(null)
  const { options: workspaceOptions } = usePelagoPipelineWorkspaceOptions(hostId)
  const [selectedWorktreeId, setSelectedWorktreeId] = useState<string>(
    () => initialWorktreeId ?? SHARED_EXPORTS_WORKTREE_VALUE
  )
  const vars = pipeline
    ? extractPipelineInputVariables(pipeline.rootNode, pipeline.defaultState)
    : []
  const hasDualSource =
    vars.some((v) => v.key === 'filePath') && vars.some((v) => v.key === 'sourceText')
  const [sourceMode, setSourceMode] = useState<'filePath' | 'sourceText'>(() => {
    const fileDef = vars.find((v) => v.key === 'filePath')?.defaultValue?.trim() ?? ''
    const textDef = vars.find((v) => v.key === 'sourceText')?.defaultValue?.trim() ?? ''
    return !fileDef && textDef ? 'sourceText' : 'filePath'
  })
  const [drafts, setDrafts] = useState<Record<string, string>>(() =>
    Object.fromEntries(vars.map((spec) => [spec.key, spec.defaultValue]))
  )
  const [submitting, setSubmitting] = useState(false)
  const submittingRef = useRef(false)
  const isBusy = busy || submitting

  const canBrowseLocal = hostId === 'local' && getLocalFilePathBridge() !== null

  const handleBrowseClick = (key: string) => {
    activeFileKeyRef.current = key
    fileInputRef.current?.click()
  }

  const handleFilePicked = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    const key = activeFileKeyRef.current
    activeFileKeyRef.current = null
    if (!file || !key) {
      return
    }
    const resolved = resolveLocalPickedPath(file)
    if (!resolved) {
      toast.error(t('pelago.pipelines.pickFileFailed', 'Could not resolve local file path.'))
      return
    }
    setDrafts((prev) => ({ ...prev, [key]: resolved }))
  }

  const handleSubmit = async () => {
    if (!pipeline || isBusy || submittingRef.current || offline) {
      return
    }
    submittingRef.current = true
    setSubmitting(true)
    try {
      const inactiveKey = sourceMode === 'filePath' ? 'sourceText' : 'filePath'
      const effectiveDrafts = hasDualSource ? { ...drafts, [inactiveKey]: '' } : drafts
      const input = buildPipelineRunInputRecord(vars, effectiveDrafts, pipeline.defaultState)
      if (hasDualSource) {
        // Explicitly clear the inactive source key so backend defaultState cannot resurrect it.
        input[inactiveKey] = ''
      }
      const worktreeId =
        selectedWorktreeId === SHARED_EXPORTS_WORKTREE_VALUE ? null : selectedWorktreeId
      const ok = await onRun(pipeline, input, worktreeId)
      if (ok) {
        onClose()
      }
    } finally {
      submittingRef.current = false
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={pipeline !== null} onOpenChange={(open) => !open && !isBusy && onClose()}>
      <DialogContent size="form" busy={isBusy}>
        <DialogHeader>
          <DialogTitle>
            {pipeline
              ? t('pelago.pipelines.runInputsTitle', 'Run "{{name}}" with Inputs', {
                  name: pipeline.name
                })
              : ''}
          </DialogTitle>
          <DialogDescription>
            {t(
              'pelago.pipelines.runInputsDesc',
              'Provide runtime values for {{input.*}} template variables (including local PDF, DOCX, XLSX, PPTX, CSV/TSV, or source files for 0-token grounding).'
            )}
          </DialogDescription>
        </DialogHeader>

        <input
          ref={fileInputRef}
          type="file"
          accept=".pdf,.docx,.xlsx,.pptx,.csv,.tsv,.txt,.md,.json,.ts,.tsx,.js,.py,.yaml,.yml,.xml,.html"
          className="hidden"
          onChange={handleFilePicked}
        />

        {pipeline ? (
          <div className="scrollbar-sleek flex max-h-96 flex-col gap-3 overflow-y-auto py-1">
            <div className="flex shrink-0 flex-col gap-1">
              <span className="text-2xs font-medium text-foreground">
                {t('pelago.pipelines.runWorkspaceLabel', 'Target Workspace (optional)')}
              </span>
              <PelagoPipelineWorkspaceSelect
                value={selectedWorktreeId}
                options={workspaceOptions}
                disabled={isBusy}
                onChange={setSelectedWorktreeId}
              />
              <p className="text-3xs text-muted-foreground">
                {t(
                  'pelago.pipelines.runWorkspaceHint',
                  'Used by write_file sinks and shell gates. Leave on Shared exports folder to write under _shared/exports/.'
                )}
              </p>
            </div>
            {hasDualSource ? (
              <div className="flex shrink-0 flex-col gap-1">
                <span className="text-2xs font-medium text-foreground">
                  {t('pelago.pipelines.sourceInputModeLabel', 'Source Input Mode')}
                </span>
                <div
                  role="radiogroup"
                  aria-label={t('pelago.pipelines.sourceInputModeLabel', 'Source Input Mode')}
                  className="grid grid-cols-2 gap-1.5"
                >
                  <Button
                    type="button"
                    size="xs"
                    role="radio"
                    aria-checked={sourceMode === 'filePath'}
                    disabled={isBusy}
                    variant={sourceMode === 'filePath' ? 'default' : 'outline'}
                    onClick={() => setSourceMode('filePath')}
                  >
                    {t('pelago.pipelines.sourceModeFile', 'Local File (filePath)')}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    role="radio"
                    aria-checked={sourceMode === 'sourceText'}
                    disabled={isBusy}
                    variant={sourceMode === 'sourceText' ? 'default' : 'outline'}
                    onClick={() => setSourceMode('sourceText')}
                  >
                    {t('pelago.pipelines.sourceModeText', 'Paste Text (sourceText)')}
                  </Button>
                </div>
              </div>
            ) : null}
            {vars
              .filter(
                (spec) =>
                  !hasDualSource ||
                  (spec.key !== 'filePath' && spec.key !== 'sourceText') ||
                  spec.key === sourceMode
              )
              .map((spec) => {
              const value = drafts[spec.key] ?? spec.defaultValue
              return (
                <div key={spec.key} className="flex shrink-0 flex-col gap-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-2xs font-medium text-foreground">
                      {`{{input.${spec.key}}}`}
                    </span>
                    <Badge variant="outline">
                      <span>
                        {spec.kind === 'filePath'
                          ? t('pelago.pipelines.inputKindFile', 'File path')
                          : spec.kind === 'multiline'
                            ? t('pelago.pipelines.inputKindText', 'Multiline')
                            : t('pelago.pipelines.inputKindValue', 'Value')}
                      </span>
                    </Badge>
                  </div>
                  {spec.kind === 'multiline' ? (
                    <Textarea
                      rows={3}
                      disabled={isBusy}
                      value={value}
                      placeholder={t(
                        'pelago.pipelines.inputValuePlaceholder',
                        'Enter value for {{key}}...',
                        { key: spec.key }
                      )}
                      onChange={(e) =>
                        setDrafts((prev) => ({ ...prev, [spec.key]: e.target.value }))
                      }
                    />
                  ) : spec.kind === 'filePath' ? (
                    <div className="flex items-center gap-1.5">
                      <Input
                        variant="code"
                        density="compact"
                        disabled={isBusy}
                        className="min-w-0 flex-1"
                        value={value}
                        placeholder={t(
                          'pelago.pipelines.inputFilePlaceholder',
                          'Select or enter workspace / document file path...'
                        )}
                        onChange={(e) =>
                          setDrafts((prev) => ({ ...prev, [spec.key]: e.target.value }))
                        }
                      />
                      {canBrowseLocal ? (
                        <Button
                          type="button"
                          size="xs"
                          variant="outline"
                          className="shrink-0"
                          disabled={isBusy}
                          onClick={() => handleBrowseClick(spec.key)}
                        >
                          <FolderOpen className="size-3" aria-hidden />
                          {t('pelago.pipelines.browseFile', 'Browse')}
                        </Button>
                      ) : null}
                    </div>
                  ) : (
                    <Input
                      density="compact"
                      disabled={isBusy}
                      value={value}
                      placeholder={t(
                        'pelago.pipelines.inputValuePlaceholder',
                        'Enter value for {{key}}...',
                        { key: spec.key }
                      )}
                      onChange={(e) =>
                        setDrafts((prev) => ({ ...prev, [spec.key]: e.target.value }))
                      }
                    />
                  )}
                </div>
              )
            })}
          </div>
        ) : null}

        <DialogFooter>
          <Button type="button" variant="ghost" size="sm" disabled={isBusy} onClick={onClose}>
            {t('pelago.common.cancel', 'Cancel')}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={isBusy || offline}
            onClick={() => void handleSubmit()}
          >
            {isBusy ? (
              <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
            ) : (
              <Play className="size-3.5" aria-hidden />
            )}
            {t('pelago.pipelines.runNow', 'Run')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
