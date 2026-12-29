// Actionable plain-language blocked cards for Company Mode code acceptance (identity setup, saving main project changes, conflict guidance).
import { useId, useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import type { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import type { LocalBranchMergePreviewResult } from '../../../shared/git/local-branch-merge-types'
import {
  buildTargetDirtyDisplayList,
  sanitizeLocalIdentityInput,
  useMainTargetWorktree
} from './pelago-company-merge-fixes'

const DEFAULT_IDENTITY_NAME = 'Pelago'

function TargetDirtyFileList({
  files,
  remainingCount,
  t
}: {
  files: readonly string[]
  remainingCount: number
  t: ReturnType<typeof useTranslate>
}): React.JSX.Element | null {
  if (files.length === 0) {
    return null
  }
  return (
    <div className="space-y-0.5">
      <ul className="list-disc space-y-0.5 pl-4 font-mono text-2xs">
        {files.map((file) => (
          <li key={file} className="truncate">
            {file}
          </li>
        ))}
      </ul>
      {remainingCount > 0 ? (
        <div className="pl-4 text-2xs opacity-80">
          {t('pelago.acceptCode.moreFilesCount', 'and {{count}} more', {
            count: remainingCount
          })}
        </div>
      ) : null}
    </div>
  )
}

export function PelagoCompanyMergeBlockedCard({
  preview,
  repoId,
  blockedMessage,
  busy,
  fixing,
  fixError,
  onSaveMainProjectChanges,
  onSetLocalIdentity,
  t
}: {
  preview: LocalBranchMergePreviewResult
  repoId?: string
  blockedMessage: string
  busy: boolean
  fixing: boolean
  fixError: string | null
  onSaveMainProjectChanges?: () => Promise<void>
  onSetLocalIdentity?: (name: string) => Promise<void>
  t: ReturnType<typeof useTranslate>
}): React.JSX.Element {
  const inputId = useId()
  const [identityName, setIdentityName] = useState(DEFAULT_IDENTITY_NAME)
  const mainWorktree = useMainTargetWorktree(preview.worktreeId, repoId, preview.targetCheckoutPath)
  const fallbackDirtyEncoded = useAppStore((state) => {
    if ((preview.targetDirtyFiles?.length ?? 0) > 0 || !mainWorktree?.id) {
      return ''
    }
    const entries = state.gitStatusByWorktree?.[mainWorktree.id]
    if (!entries || entries.length === 0) {
      return ''
    }
    const unique: string[] = []
    const seen = new Set<string>()
    for (const entry of entries) {
      const normalized = entry.path.replaceAll('\\', '/').trim()
      if (normalized && !seen.has(normalized)) {
        seen.add(normalized)
        unique.push(normalized)
      }
    }
    return unique.join('\u0000')
  })
  const fallbackDirtyPaths = fallbackDirtyEncoded ? fallbackDirtyEncoded.split('\u0000') : []

  // Saving unsaved main-project changes also needs a Git name, so ask for the name first when missing.
  const needsIdentitySetup =
    preview.blockedCode === 'missing_git_identity' ||
    (preview.blockedCode === 'target_dirty' && preview.hasIdentity === false)

  if (needsIdentitySetup && onSetLocalIdentity) {
    const cleanedName = sanitizeLocalIdentityInput(identityName)
    return (
      <form
        data-pelago-local-merge-blocked=""
        data-pelago-company-fix="identity"
        className="flex flex-col gap-2.5 rounded-lg border border-border bg-muted/30 p-3 text-xs text-foreground"
        onSubmit={(e) => {
          e.preventDefault()
          if (busy || !cleanedName) {
            return
          }
          void onSetLocalIdentity(cleanedName)
        }}
      >
        <div className="flex flex-col gap-1">
          <label htmlFor={inputId} className="font-medium text-foreground">
            {t('pelago.acceptCode.identityNameLabel', 'Name for saving code')}
          </label>
          <Input
            id={inputId}
            density="compact"
            surface="background"
            value={identityName}
            maxLength={80}
            disabled={busy}
            onChange={(e) => setIdentityName(e.target.value)}
          />
          <p className="text-2xs text-muted-foreground">
            {t(
              'pelago.acceptCode.identityNameHint',
              'Pelago records this name when it saves code in this project. If you publish the code later, others can see it.'
            )}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            type="submit"
            size="sm"
            variant="default"
            disabled={busy || !cleanedName}
            data-pelago-set-local-identity=""
          >
            {fixing ? <LoadingSpinner className="size-3.5" /> : null}
            <span>
              {fixing
                ? t('pelago.acceptCode.identitySavingBtn', 'Saving…')
                : t('pelago.acceptCode.identityUseNameBtn', 'Use this name')}
            </span>
          </Button>
        </div>
        {fixError ? (
          <p role="alert" className="break-words text-2xs text-destructive">
            {fixError}
          </p>
        ) : null}
      </form>
    )
  }

  if (preview.blockedCode === 'target_dirty') {
    const dirtyList = buildTargetDirtyDisplayList(preview, fallbackDirtyPaths)
    if (mainWorktree && onSaveMainProjectChanges) {
      return (
        <div
          data-pelago-local-merge-blocked=""
          data-pelago-company-fix="target_dirty"
          className="flex flex-col gap-2.5 rounded-lg border border-border bg-muted/30 p-3 text-xs text-foreground"
        >
          <div className="break-words">
            {t(
              'pelago.acceptCode.targetDirtyActionDesc',
              'Your main project has {{count}} unsaved change(s). Save them first so you can use these changes.',
              { count: preview.targetDirtyCount }
            )}
          </div>
          <div className="text-muted-foreground">
            <TargetDirtyFileList
              files={dirtyList.files}
              remainingCount={dirtyList.remainingCount}
              t={t}
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="default"
              disabled={busy}
              data-pelago-save-main-changes=""
              onClick={() => void onSaveMainProjectChanges()}
            >
              {fixing ? <LoadingSpinner className="size-3.5" /> : null}
              <span>
                {fixing
                  ? t('pelago.acceptCode.savingMainProjectBtn', 'Saving…')
                  : t('pelago.acceptCode.saveMainProjectBtn', 'Save them first')}
              </span>
            </Button>
            <span className="min-w-0 flex-1 break-words text-2xs text-muted-foreground">
              {t(
                'pelago.acceptCode.saveMainProjectHint',
                'This creates a save point in this project on your computer only. Nothing will be uploaded.'
              )}
            </span>
          </div>
          {fixError ? (
            <p role="alert" className="break-words text-2xs text-destructive">
              {fixError}
            </p>
          ) : null}
        </div>
      )
    }

    return (
      <div
        role="alert"
        data-pelago-local-merge-blocked=""
        className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
      >
        <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="break-words">{blockedMessage}</div>
          <TargetDirtyFileList
            files={dirtyList.files}
            remainingCount={dirtyList.remainingCount}
            t={t}
          />
        </div>
      </div>
    )
  }

  return (
    <div
      role="alert"
      data-pelago-local-merge-blocked=""
      className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
    >
      <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="break-words">{blockedMessage}</div>
        {preview.conflictFiles.length > 0 ? (
          <ul className="list-disc space-y-0.5 pl-4 font-mono text-2xs">
            {preview.conflictFiles.slice(0, 8).map((file) => (
              <li key={file} className="truncate">
                {file}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  )
}
