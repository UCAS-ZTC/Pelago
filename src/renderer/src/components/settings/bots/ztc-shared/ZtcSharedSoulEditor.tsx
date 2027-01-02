// Editorial Company SOUL.md editor block shared by frameless and classic Shared Bot Hub layouts.
import { useEffect, useRef } from 'react'
import { FileText, Loader2, Plus, Save } from 'lucide-react'
import { PelagoDraftStatusBanner } from '@/components/pelago-drafts/PelagoDraftStatusBanner'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  isLineEndingNormalizedEqual,
  type DraftProtectionMode
} from '@/lib/drafts/encrypted-scoped-drafts'
import { usePelagoUnsavedConfirm } from './use-pelago-unsaved-confirm'
import type { SoulConflictState } from './use-ztc-shared-hub-state'

function joinDisplayPath(base: string, child: string): string {
  const sep = base.includes('\\') ? '\\' : '/'
  return `${base.replace(/[\\/]+$/, '')}${sep}${child}`
}

export function ZtcSharedSoulEditor({
  folder,
  soulDraft,
  savedSoul,
  saving,
  offline = false,
  frameless,
  conflict = null,
  restored = null,
  protection = 'os',
  onChange,
  onSave,
  onDiscard,
  onOverwriteConflict,
  onReloadConflict
}: {
  folder: string
  soulDraft: string
  savedSoul: string
  saving: boolean
  offline?: boolean
  frameless: boolean
  conflict?: SoulConflictState | null
  restored?: { savedAt: number } | null
  protection?: DraftProtectionMode
  onChange: (next: string) => void
  onSave: () => void
  onDiscard?: () => void
  onOverwriteConflict?: () => void
  onReloadConflict?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const confirmDiscard = usePelagoUnsavedConfirm()
  const editorRef = useRef<HTMLDivElement>(null)
  const savingRef = useRef(saving)
  savingRef.current = saving
  const onDiscardRef = useRef(onDiscard)
  onDiscardRef.current = onDiscard
  useEffect(() => {
    const editor = editorRef.current
    if (!editor) {
      return
    }
    const handleEvent = () => {
      if (!savingRef.current) {
        onDiscardRef.current?.()
      }
    }
    editor.addEventListener('pelago-discard-confirmed', handleEvent)
    return () => editor.removeEventListener('pelago-discard-confirmed', handleEvent)
  }, [])
  const dirty = conflict
    ? !isLineEndingNormalizedEqual(soulDraft, conflict.diskSoul)
    : !isLineEndingNormalizedEqual(soulDraft, savedSoul)
  const lineCount = soulDraft.length === 0 ? 0 : soulDraft.split(/\r?\n/).length
  const charCount = soulDraft.length
  const showStarterPresets = soulDraft.trim().length === 0
  const soulDisplayPath = joinDisplayPath(folder, 'SOUL.md')
  const starterPresets = showStarterPresets
    ? [
        {
          id: 'concise',
          label: t('pelago.shared.soul.presetConcise', 'Concise & Verified'),
          body: t(
            'pelago.shared.soul.presetConciseBody',
            '# Company Communication & Verification Charter\n\n- Lead with the conclusion and concrete next steps.\n- Cite exact file paths, links, or command output for every factual claim.\n- State uncertainty or missing data clearly instead of guessing.\n'
          )
        },
        {
          id: 'engineering',
          label: t('pelago.shared.soul.presetEngineering', 'Engineering Standards'),
          body: t(
            'pelago.shared.soul.presetEngineeringBody',
            '# Engineering & Quality Standards\n\n- Keep changes focused, minimal, and easy to review.\n- Run typecheck, lint, and targeted tests before reporting completion.\n- Preserve backwards compatibility and never swallow errors silently.\n'
          )
        },
        {
          id: 'bilingual',
          label: t('pelago.shared.soul.presetBilingual', 'Bilingual Tone'),
          body: t(
            'pelago.shared.soul.presetBilingualBody',
            '# Language & Tone Guidelines\n\n- Reply in the same language the user writes in.\n- Keep code identifiers, file paths, and product terms in their original casing.\n- Stay calm, direct, and collaborative across all team handoffs.\n'
          )
        }
      ]
    : []

  const handleDiscard = async (): Promise<void> => {
    const ok = await confirmDiscard({
      title: t('ztc.shared.discardSoulTitle', 'Discard unsaved changes?'),
      description: t(
        'ztc.shared.discardSoulDesc',
        'Your changes to company policies are not saved and will be lost.'
      )
    })
    if (!ok) {
      return
    }
    if (onDiscard) {
      onDiscard()
    } else {
      onChange(conflict ? conflict.diskSoul : savedSoul)
    }
  }

  return (
    <div
      ref={editorRef}
      data-pelago-unsaved-dirty={dirty ? 'true' : undefined}
      className={cn(
        'flex flex-col gap-3',
        frameless &&
          'min-h-0 flex-1 rounded-xl border border-border bg-card p-5 pelago-surface-card'
      )}
    >
      {frameless ? (
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 space-y-0.5">
            <h2 className="text-sm font-semibold text-foreground">
              {t('ztc.shared.tabInstructions', 'Company Rules')}
            </h2>
            <p className="max-w-[72ch] text-2xs leading-relaxed text-muted-foreground">
              {t(
                'pelago.shared.soulDesc',
                'Rules every employee in the company follows. A change applies from their next reply.'
              )}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2 text-3xs tabular-nums">
            <span className="rounded-md bg-muted/60 px-2 py-0.5 font-mono text-muted-foreground">
              {t('pelago.shared.soul.stats', '{{lines}} lines · {{chars}} chars', {
                lines: lineCount,
                chars: charCount
              })}
            </span>
            <span
              className={cn(
                'rounded-md border px-2 py-0.5 font-medium',
                dirty
                  ? 'border-[var(--status-warning-border)] bg-[var(--status-warning-background)] text-foreground'
                  : 'border-border/70 bg-card text-muted-foreground'
              )}
            >
              {dirty
                ? t('pelago.shared.soul.unsaved', 'Unsaved')
                : t('pelago.shared.soul.saved', 'Saved')}
            </span>
          </div>
        </div>
      ) : null}
      <PelagoDraftStatusBanner
        conflict={
          conflict ? { diskText: conflict.diskSoul, diskSignature: conflict.diskSignature } : null
        }
        draftText={soulDraft}
        restored={restored}
        protection={protection}
        dirty={dirty}
        saving={saving}
        offline={offline}
        legacySoulConflictAttr
        conflictTitle={t(
          'ztc.shared.soulConflictTitle',
          'Company policies changed elsewhere — your draft is safe'
        )}
        conflictDetail={t(
          'ztc.shared.soulConflictDetail',
          'Someone or an employee updated company policies since you opened this page. Choose whether to overwrite with your draft or load the latest version.'
        )}
        onReloadDisk={onReloadConflict}
        onOverwriteMine={onOverwriteConflict}
        onDiscardRestored={onDiscard}
      />
      {starterPresets.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-3xs font-medium text-muted-foreground">
            {t('pelago.shared.soul.starterHint', 'Starter templates:')}
          </span>
          {starterPresets.map((preset) => (
            <button
              key={preset.id}
              type="button"
              disabled={offline}
              onClick={() => onChange(preset.body)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-border/80 bg-muted/35 px-2.5 py-1 text-3xs font-medium text-foreground/90 transition-colors hover:border-primary/40 hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Plus className="size-3 shrink-0 text-primary" aria-hidden />
              <span>{preset.label}</span>
            </button>
          ))}
        </div>
      ) : null}
      <Textarea
        variant="code"
        value={soulDraft}
        disabled={offline}
        onChange={(event) => onChange(event.target.value)}
        className={
          frameless
            ? 'min-h-[clamp(12rem,36dvh,20rem)] flex-1 resize-none'
            : 'min-h-[12rem]'
        }
        aria-label={t('ztc.shared.instructionsAria', 'Company policies for all employees')}
      />
      <div
        className={cn(
          'flex flex-wrap items-center justify-between gap-2',
          frameless && 'border-t border-border/70 pt-3'
        )}
      >
        <span
          title={soulDisplayPath}
          className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-md bg-muted/45 px-2 py-1 text-2xs text-muted-foreground"
        >
          <FileText className="size-3 shrink-0 text-muted-foreground/80" aria-hidden />
          <span className="truncate">
            {t('pelago.shared.soul.fileLabel', 'Saved locally')}
          </span>
        </span>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {dirty ? (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={saving || offline}
              onClick={() => void handleDiscard()}
            >
              {t('ztc.shared.discard', 'Discard')}
            </Button>
          ) : null}
          <Button type="button" size="xs" disabled={!dirty || saving || offline} onClick={onSave}>
            {saving ? (
              <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
            ) : (
              <Save className="size-3.5" aria-hidden />
            )}
            {saving
              ? t('ztc.shared.saving', 'Saving…')
              : t('ztc.shared.saveInstructions', 'Save instructions')}
          </Button>
        </div>
      </div>
    </div>
  )
}
