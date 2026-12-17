// Manual local-file Verify (0-token) & AI Grounded Extract dialog for PelagoLocalArtifactsView.
import { useRef, useState } from 'react'
import { FolderOpen, Loader2 } from 'lucide-react'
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
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import type { PelagoArtifactsRuntimeTarget } from '@/components/pelago-evidence/pelago-artifacts-client'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useTranslate } from '@/i18n/use-translate'
import { basename } from '@/lib/path'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { PelagoVerifiedArtifactSummary } from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'
import {
  NO_WORKSPACE_VALUE,
  runManualLocalArtifactCreate,
  useArtifactWorkspaceOptions,
  validateManualArtifactCreateInput,
  type ArtifactCreateMode,
  type ArtifactExtractModelTier,
  type ArtifactSourceInputMode
} from './pelago-local-artifact-create-helpers'
import {
  PelagoLocalArtifactCreateModeFields,
  PelagoLocalArtifactCreateModeTabs,
  PelagoLocalArtifactSourceToggle
} from './PelagoLocalArtifactCreateFields'

export { parseManualVerifyClaims } from './pelago-local-artifact-create-helpers'

export function PelagoLocalArtifactCreateDialog({
  open,
  hostId,
  hostTarget,
  onOpenChange,
  onCreated
}: {
  open: boolean
  hostId: ExecutionHostId
  hostTarget: PelagoArtifactsRuntimeTarget
  onOpenChange: (open: boolean) => void
  onCreated: (summary: PelagoVerifiedArtifactSummary) => void
}): React.JSX.Element {
  const t = useTranslate()
  const mountedRef = useMountedRef()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const { workspaceOptions, defaultWorkspaceId } = useArtifactWorkspaceOptions(hostId)

  const [mode, setMode] = useState<ArtifactCreateMode>('verify')
  const [sourceMode, setSourceMode] = useState<ArtifactSourceInputMode>('file')
  const [workspaceId, setWorkspaceId] = useState<string>(defaultWorkspaceId)
  const [filePath, setFilePath] = useState('')
  const [sourceText, setSourceText] = useState('')
  const [title, setTitle] = useState('')
  const [claimsText, setClaimsText] = useState('')
  const [instructions, setInstructions] = useState('')
  const [classesText, setClassesText] = useState('')
  const [modelTier, setModelTier] = useState<ArtifactExtractModelTier>('auto')
  const [customModelSpec, setCustomModelSpec] = useState('')
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  const canBrowseLocalFile =
    hostTarget.kind === 'local' &&
    typeof window !== 'undefined' &&
    typeof window.api?.fs?.getPathForFile === 'function'

  const resetForm = (): void => {
    setFilePath('')
    setSourceText('')
    setTitle('')
    setClaimsText('')
    setInstructions('')
    setClassesText('')
    setModelTier('auto')
    setCustomModelSpec('')
    setFormError(null)
    setWorkspaceId(defaultWorkspaceId)
  }

  const handleFilePicked = (event: React.ChangeEvent<HTMLInputElement>): void => {
    const file = event.target.files?.[0]
    event.target.value = ''
    const resolvedPath = file ? window.api?.fs?.getPathForFile?.(file) : undefined
    if (resolvedPath) {
      setFilePath(resolvedPath)
      setWorkspaceId(NO_WORKSPACE_VALUE)
      if (!title.trim()) {
        setTitle(basename(resolvedPath))
      }
      setFormError(null)
    }
  }

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    if (busy) {
      return
    }
    const validationError = validateManualArtifactCreateInput({
      mode,
      sourceMode,
      filePath,
      sourceText,
      claimsText,
      instructions
    })
    if (validationError === 'missing-file') {
      setFormError(
        t('pelago.artifacts.createFileRequired', 'Enter or select a local file path to verify.')
      )
      return
    }
    if (validationError === 'missing-text') {
      setFormError(
        t('pelago.artifacts.createTextRequired', 'Paste source text to verify or extract against.')
      )
      return
    }
    if (validationError === 'missing-claims') {
      setFormError(
        t(
          'pelago.artifacts.createClaimsRequired',
          'Enter at least one exact quote or claim (one per line) to verify.'
        )
      )
      return
    }
    if (validationError === 'missing-instructions') {
      setFormError(
        t(
          'pelago.artifacts.createInstructionsRequired',
          'Enter extraction instructions describing what structured facts to ground.'
        )
      )
      return
    }
    setBusy(true)
    setFormError(null)
    try {
      const summary = await runManualLocalArtifactCreate({
        mode,
        sourceMode,
        filePath: filePath.trim(),
        sourceText,
        title,
        workspaceId,
        claimsText,
        instructions,
        classesText,
        modelTier,
        customModelSpec,
        hostTarget
      })
      if (!mountedRef.current) {
        return
      }
      onCreated(summary)
      resetForm()
      onOpenChange(false)
      toast.success(
        t(
          'pelago.artifacts.createdToast',
          'Verified artifact saved ({{grounded}}/{{total}} grounded)',
          {
            grounded: summary.verification.groundedCount,
            total: summary.verification.totalClaims
          }
        )
      )
    } catch (err: unknown) {
      if (mountedRef.current) {
        setFormError(
          err instanceof Error
            ? err.message
            : t('pelago.artifacts.createFailed', 'Could not create verified artifact.')
        )
      }
    } finally {
      if (mountedRef.current) {
        setBusy(false)
      }
    }
  }

  const handleOpenChange = (nextOpen: boolean): void => {
    if (!busy) {
      if (!nextOpen) {
        setFormError(null)
      }
      onOpenChange(nextOpen)
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-lg sm:max-w-lg" data-pelago-artifact-create-dialog="">
        <DialogHeader>
          <DialogTitle>
            {t('pelago.artifacts.createDialogTitle', 'Verify or Extract Local File')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'pelago.artifacts.createDialogDesc',
              'Ground quotes or structured facts directly against a local file, PDF, CSV, spreadsheet, or Markdown document.'
            )}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={(event) => void handleSubmit(event)} className="space-y-4">
          <PelagoLocalArtifactCreateModeTabs
            mode={mode}
            busy={busy}
            onSelectMode={(next) => {
              setMode(next)
              setFormError(null)
            }}
          />

          <PelagoLocalArtifactSourceToggle
            sourceMode={sourceMode}
            busy={busy}
            onSelectSourceMode={(next) => {
              setSourceMode(next)
              setFormError(null)
            }}
          />

          {sourceMode === 'file' ? (
            <>
              {workspaceOptions.length > 0 ? (
                <div className="space-y-1.5">
                  <Label htmlFor="pelago-artifact-workspace">
                    {t('pelago.artifacts.workspaceLabel', 'Workspace (optional)')}
                  </Label>
                  <Select value={workspaceId} onValueChange={setWorkspaceId} disabled={busy}>
                    <SelectTrigger id="pelago-artifact-workspace">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NO_WORKSPACE_VALUE}>
                        {t('pelago.artifacts.workspaceNone', 'Any local file (absolute path)')}
                      </SelectItem>
                      {workspaceOptions.map((option) => (
                        <SelectItem key={option.id} value={option.id}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ) : null}

              <div className="space-y-1.5">
                <Label htmlFor="pelago-artifact-file-path">
                  {t('pelago.artifacts.filePathLabel', 'Local file path')}
                </Label>
                <div className="flex items-center gap-2">
                  <Input
                    id="pelago-artifact-file-path"
                    value={filePath}
                    onChange={(e) => {
                      setFilePath(e.target.value)
                      if (formError) { setFormError(null) }
                    }}
                    disabled={busy}
                    placeholder={
                      workspaceId !== NO_WORKSPACE_VALUE
                        ? t('pelago.artifacts.filePathRelPlaceholder', 'e.g. docs/q1-report.md')
                        : t(
                            'pelago.artifacts.filePathAbsPlaceholder',
                            'e.g. /path/to/report.pdf or C:\\docs\\notes.md'
                          )
                    }
                  />
                  {canBrowseLocalFile ? (
                    <>
                      <input ref={fileInputRef} type="file" className="hidden" onChange={handleFilePicked} />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => fileInputRef.current?.click()}
                      >
                        <FolderOpen className="size-3.5" aria-hidden />
                        <span>{t('pelago.artifacts.browseFile', 'Browse')}</span>
                      </Button>
                    </>
                  ) : null}
                </div>
              </div>
            </>
          ) : (
            <div className="space-y-1.5">
              <Label htmlFor="pelago-artifact-source-text">
                {t('pelago.artifacts.sourceTextLabel', 'Source text')}
              </Label>
              <textarea
                id="pelago-artifact-source-text"
                rows={4}
                value={sourceText}
                onChange={(e) => {
                  setSourceText(e.target.value)
                  if (formError) { setFormError(null) }
                }}
                disabled={busy}
                placeholder={t(
                  'pelago.artifacts.sourceTextPlaceholder',
                  'Paste report excerpts, meeting notes, or contract text to ground claims against...'
                )}
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="pelago-artifact-title">
              {t('pelago.artifacts.titleLabel', 'Artifact title (optional)')}
            </Label>
            <Input
              id="pelago-artifact-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              disabled={busy}
              placeholder={t(
                'pelago.artifacts.titlePlaceholder',
                'Defaults to the file name if left empty'
              )}
            />
          </div>

          <PelagoLocalArtifactCreateModeFields
            mode={mode}
            busy={busy}
            claimsText={claimsText}
            instructions={instructions}
            classesText={classesText}
            modelTier={modelTier}
            customModelSpec={customModelSpec}
            onClaimsChange={(next) => {
              setClaimsText(next)
              setFormError(null)
            }}
            onInstructionsChange={(next) => {
              setInstructions(next)
              setFormError(null)
            }}
            onClassesChange={setClassesText}
            onModelTierChange={setModelTier}
            onCustomModelSpecChange={setCustomModelSpec}
          />

          {formError ? (
            <p role="alert" className="text-xs text-destructive">
              {formError}
            </p>
          ) : null}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => handleOpenChange(false)}
            >
              {t('bots.new.cancel', 'Cancel')}
            </Button>
            <Button type="submit" size="sm" disabled={busy}>
              {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
              <span>
                {mode === 'verify'
                  ? t('pelago.artifacts.submitVerify', 'Verify locally')
                  : t('pelago.artifacts.submitExtract', 'Extract & ground')}
              </span>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
