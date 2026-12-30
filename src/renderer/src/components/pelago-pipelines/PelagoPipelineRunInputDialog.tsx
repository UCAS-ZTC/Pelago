// Runtime Input Dialog for SOP Pipelines referencing `{{input.*}}` variables (supports local OS file picker & defaultState prefill).
import { useRef, useState } from 'react'
import { AlertTriangle, Loader2, Play } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import { preventOutsideDismissWhenDirty } from '@/lib/overlay-interaction/outside-dismiss-guard'
import { runWithFinally } from '@/lib/run-with-finally'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineNode
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  buildPipelineRunInputRecord,
  extractPipelineInputVariables
} from '../../../../shared/ztc-bots/pelago-pipeline-input-vars'
import { PelagoPipelineRunInputField } from './PelagoPipelineRunInputField'
import {
  PelagoDetectedTestCommandBanner,
  PelagoPipelineWorkspaceSelect
} from './PelagoPipelineWorkspaceField'
import { withReadableExamples } from './pelago-pipeline-blueprint-inputs'
import type { PelagoPipelinesRpcTarget } from './pelago-pipelines-client'
import {
  SHARED_EXPORTS_WORKTREE_VALUE,
  usePelagoPipelineWorkspaceOptions
} from './use-pelago-pipeline-actions'

export { PelagoPipelineWorkspaceSelect } from './PelagoPipelineWorkspaceField'

function pipelineHasAutoTestShellGate(node: PelagoPipelineNode): boolean {
  if (node.kind === 'gate_step') {
    return node.gate.kind === 'shell' && node.gate.commandMode === 'auto_test'
  }
  if (node.kind === 'sequence') {
    return node.steps.some(pipelineHasAutoTestShellGate)
  }
  if (node.kind === 'parallel') {
    return node.branches.some(pipelineHasAutoTestShellGate)
  }
  if (node.kind === 'loop') {
    return node.body.some(pipelineHasAutoTestShellGate)
  }
  if (node.kind === 'branch') {
    return (
      node.thenSteps.some(pipelineHasAutoTestShellGate) ||
      (node.elseSteps ?? []).some(pipelineHasAutoTestShellGate)
    )
  }
  return false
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
  target,
  initialWorktreeId,
  isTrial = false,
  offline,
  busy,
  onClose,
  onRun
}: {
  pipeline: PelagoPipelineDefinition | null
  hostId: ExecutionHostId
  target?: PelagoPipelinesRpcTarget
  initialWorktreeId?: string | null
  /** A trial of a plan takes no project of its own, so none is asked for. */
  isTrial?: boolean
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
  const requiresWorkspace = Boolean(pipeline?.requiresWorkspace)
  const [selectedWorktreeId, setSelectedWorktreeId] = useState<string>(() => {
    if (
      initialWorktreeId &&
      (!requiresWorkspace || initialWorktreeId !== SHARED_EXPORTS_WORKTREE_VALUE)
    ) {
      return initialWorktreeId
    }
    return requiresWorkspace ? (workspaceOptions[0]?.id ?? '') : SHARED_EXPORTS_WORKTREE_VALUE
  })
  const effectiveWorktreeId = requiresWorkspace
    ? selectedWorktreeId &&
      selectedWorktreeId !== SHARED_EXPORTS_WORKTREE_VALUE &&
      (workspaceOptions.length === 0 || workspaceOptions.some((w) => w.id === selectedWorktreeId))
      ? selectedWorktreeId
      : (workspaceOptions[0]?.id ?? '')
    : selectedWorktreeId
  const missingRequiredWorkspace =
    !isTrial &&
    requiresWorkspace &&
    (!effectiveWorktreeId || effectiveWorktreeId === SHARED_EXPORTS_WORKTREE_VALUE)
  const defaults = withReadableExamples(pipeline?.defaultState, t)
  const vars = pipeline ? extractPipelineInputVariables(pipeline.rootNode, defaults) : []
  const fileSourceKey = vars.some((v) => v.key === 'filePath')
    ? 'filePath'
    : vars.some((v) => v.key === 'sourceFile')
      ? 'sourceFile'
      : null
  const hasDualSource = fileSourceKey !== null && vars.some((v) => v.key === 'sourceText')
  const [sourceMode, setSourceMode] = useState<'file' | 'text'>(() => {
    const fileDef = fileSourceKey
      ? (vars.find((v) => v.key === fileSourceKey)?.defaultValue?.trim() ?? '')
      : ''
    const textDef = vars.find((v) => v.key === 'sourceText')?.defaultValue?.trim() ?? ''
    return !fileDef && textDef ? 'text' : 'file'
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
    if (!pipeline || isBusy || submittingRef.current || offline || missingRequiredWorkspace) {
      return
    }
    submittingRef.current = true
    setSubmitting(true)
    await runWithFinally(
      async () => {
        const inactiveKey =
          hasDualSource && fileSourceKey
            ? sourceMode === 'file'
              ? 'sourceText'
              : fileSourceKey
            : null
        const effectiveDrafts = inactiveKey ? { ...drafts, [inactiveKey]: '' } : drafts
        const input = buildPipelineRunInputRecord(vars, effectiveDrafts, defaults)
        if (inactiveKey) {
          // Explicitly clear the inactive source key so backend defaultState cannot resurrect it.
          input[inactiveKey] = ''
        }
        const worktreeId =
          !effectiveWorktreeId || effectiveWorktreeId === SHARED_EXPORTS_WORKTREE_VALUE
            ? null
            : effectiveWorktreeId
        const ok = await onRun(pipeline, input, worktreeId)
        if (ok) {
          onClose()
        }
      },
      () => {
        submittingRef.current = false
        setSubmitting(false)
      }
    )
  }

  return (
    <Dialog open={pipeline !== null} onOpenChange={(open) => !open && !isBusy && onClose()}>
      <DialogContent
        size="form"
        busy={isBusy}
        onInteractOutside={preventOutsideDismissWhenDirty(() =>
          vars.some((spec) => (drafts[spec.key] ?? '') !== spec.defaultValue)
        )}
      >
        <DialogHeader>
          <DialogTitle>
            {pipeline
              ? isTrial
                ? t('pelago.workflows.trial.inputTitle', 'Try “{{name}}” once', {
                    name: pipeline.name
                  })
                : t('pelago.pipelines.runInputsTitle', 'Run "{{name}}"', { name: pipeline.name })
              : ''}
          </DialogTitle>
          <DialogDescription>
            {t(
              'pelago.pipelines.runInputsDesc',
              'Fill in what this run should work with. Where a file is needed, choose a PDF, Word, Excel, PowerPoint, table or code file on this computer.'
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
            {isTrial ? null : (
              <div className="flex shrink-0 flex-col gap-1">
                <span className="text-2xs font-medium text-foreground">
                  {requiresWorkspace
                    ? t(
                        'pelago.pipelines.runWorkspaceRequiredLabel',
                        'Project to run in (required)'
                      )
                    : t('pelago.pipelines.runWorkspaceLabel', 'Project to run in (optional)')}
                </span>
                <PelagoPipelineWorkspaceSelect
                  value={effectiveWorktreeId}
                  options={workspaceOptions}
                  required={requiresWorkspace}
                  disabled={isBusy}
                  onChange={setSelectedWorktreeId}
                />
                {missingRequiredWorkspace ? (
                  <div
                    role="alert"
                    className="flex items-start gap-1.5 rounded-md border border-[var(--status-warning-border)] bg-[var(--status-warning-background)] px-2.5 py-1.5 text-3xs text-foreground"
                  >
                    <AlertTriangle className="mt-0.5 size-3 shrink-0" aria-hidden />
                    <span>
                      {t(
                        'pelago.pipelines.runWorkspaceRequiredHint',
                        'This workflow needs a code repository or a folder. Employees change a separate copy, not your original files.'
                      )}
                    </span>
                  </div>
                ) : (
                  <p className="text-3xs text-muted-foreground">
                    {requiresWorkspace
                      ? t(
                          'pelago.pipelines.runWorkspaceIsolatedHint',
                          'Employees change a separate copy, not your original files. For a plain folder, you can apply or undo the changes with one click afterwards.'
                        )
                      : t(
                          'pelago.pipelines.runWorkspaceHint',
                          'Used when the workflow saves files or runs check commands. If you choose none, files go to the shared exports folder (_shared/exports/).'
                        )}
                  </p>
                )}
                <PelagoDetectedTestCommandBanner
                  worktreeId={
                    effectiveWorktreeId && effectiveWorktreeId !== SHARED_EXPORTS_WORKTREE_VALUE
                      ? effectiveWorktreeId
                      : null
                  }
                  target={target}
                  enabled={Boolean(
                    !offline &&
                    effectiveWorktreeId &&
                    effectiveWorktreeId !== SHARED_EXPORTS_WORKTREE_VALUE &&
                    (pipelineHasAutoTestShellGate(pipeline.rootNode) ||
                      vars.some((v) => v.key === 'testCommand'))
                  )}
                />
              </div>
            )}
            {hasDualSource ? (
              <div className="flex shrink-0 flex-col gap-1">
                <span className="text-2xs font-medium text-foreground">
                  {t('pelago.pipelines.sourceInputModeLabel', 'Where the material comes from')}
                </span>
                <div
                  role="radiogroup"
                  aria-label={t(
                    'pelago.pipelines.sourceInputModeLabel',
                    'Where the material comes from'
                  )}
                  className="grid grid-cols-2 gap-1.5"
                >
                  <Button
                    type="button"
                    size="xs"
                    role="radio"
                    aria-checked={sourceMode === 'file'}
                    disabled={isBusy}
                    variant={sourceMode === 'file' ? 'default' : 'outline'}
                    onClick={() => setSourceMode('file')}
                  >
                    {t('pelago.pipelines.sourceModeFile', 'Choose a local file')}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    role="radio"
                    aria-checked={sourceMode === 'text'}
                    disabled={isBusy}
                    variant={sourceMode === 'text' ? 'default' : 'outline'}
                    onClick={() => setSourceMode('text')}
                  >
                    {t('pelago.pipelines.sourceModeText', 'Paste text')}
                  </Button>
                </div>
              </div>
            ) : null}
            {vars
              .filter(
                (spec) =>
                  !hasDualSource ||
                  !fileSourceKey ||
                  (spec.key !== fileSourceKey && spec.key !== 'sourceText') ||
                  (sourceMode === 'file' ? spec.key === fileSourceKey : spec.key === 'sourceText')
              )
              .map((spec) => (
                <PelagoPipelineRunInputField
                  key={spec.key}
                  spec={spec}
                  value={drafts[spec.key] ?? spec.defaultValue}
                  disabled={isBusy}
                  canBrowseLocal={canBrowseLocal}
                  onChange={(nextValue) =>
                    setDrafts((prev) => ({ ...prev, [spec.key]: nextValue }))
                  }
                  onBrowse={handleBrowseClick}
                />
              ))}
          </div>
        ) : null}

        <DialogFooter>
          <Button type="button" variant="ghost" size="sm" disabled={isBusy} onClick={onClose}>
            {t('pelago.common.cancel', 'Cancel')}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={isBusy || offline || missingRequiredWorkspace}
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
