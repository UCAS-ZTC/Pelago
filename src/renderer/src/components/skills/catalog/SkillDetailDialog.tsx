// Detail and in-app SKILL.md viewer/editor dialog for discovered and shared Pelago skills.
import { useEffect, useState } from 'react'
import { ClipboardCopy, FolderOpen, Loader2, Pencil, Save, Share2, Trash2 } from 'lucide-react'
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
import { Textarea } from '@/components/ui/textarea'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { INSTALLED_AGENT_SKILLS_CHANGED_EVENT } from '@/hooks/skills/discovery/installed-agent-skills-change-event'
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { formatClipboardFilePath } from '@/lib/clipboard/clipboard-file-path'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import type { DiscoveredSkill } from '../../../../../shared/skills/discovery/skills'
import { sourceKindLabel } from '../presentation/skill-display-labels'
import { skillAgentLabel } from './skill-agent-filter'

const UPDATED_OPTIONS: Intl.DateTimeFormatOptions = {
  year: 'numeric',
  month: 'short',
  day: 'numeric'
}

function DetailRow({
  label,
  children
}: {
  label: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </>
  )
}

/** Root provenance identifies every consuming agent, unlike the coarse provider tag. */
function agentNames(
  skill: DiscoveredSkill,
  agentByRootPath: ReadonlyMap<string, string>
): string[] {
  const roots = skill.rootPaths?.length ? skill.rootPaths : [skill.rootPath]
  const labels = roots
    .map((root) => agentByRootPath.get(root))
    .filter((agent): agent is string => Boolean(agent))
    .map(skillAgentLabel)
  return [...new Set(labels)].sort((left, right) => left.localeCompare(right))
}

export function SkillDetailDialog({
  skill,
  agentByRootPath,
  shareable,
  deletable,
  deleteDisabledReason,
  onOpenChange,
  onShare,
  onDelete,
  onReveal,
  onSaved,
  ownerHostId
}: {
  skill: DiscoveredSkill | null
  agentByRootPath: ReadonlyMap<string, string>
  shareable: boolean
  deletable: boolean
  /** Remote deletion is supported, so disabled actions need a specific cause. */
  deleteDisabledReason: string | null
  onOpenChange: (open: boolean) => void
  onShare?: () => void
  onDelete?: () => void
  onReveal: () => void
  onSaved?: (skill: DiscoveredSkill, content: string) => void
  /** Host the skill file lives on. */
  ownerHostId: ExecutionHostId
}): React.JSX.Element | null {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const [content, setContent] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [loadingContent, setLoadingContent] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  const isLocalHost = ownerHostId === LOCAL_EXECUTION_HOST_ID
  const canEditInApp =
    Boolean(skill) &&
    isLocalHost &&
    skill?.sourceKind !== 'bundled' &&
    skill?.sourceKind !== 'plugin' &&
    typeof window.api?.fs?.writeFile === 'function'

  useEffect(() => {
    setEditing(false)
    setSaveError(null)
    setLoadError(null)
    setContent(null)
    setDraft('')
    if (!skill || !isLocalHost || typeof window.api?.fs?.readFile !== 'function') {
      setLoadingContent(false)
      return
    }
    let live = true
    setLoadingContent(true)
    void window.api.fs
      .readFile({ filePath: skill.skillFilePath, access: { kind: 'user-file' } })
      .then((result) => {
        if (!live) {
          return
        }
        if (result && !result.isBinary && typeof result.content === 'string') {
          setContent(result.content)
          setDraft(result.content)
        }
      })
      .catch((err: unknown) => {
        if (live) {
          setLoadError(
            err instanceof Error
              ? err.message
              : t('pelago.skills.readFileFailed', 'Could not read skill instructions.')
          )
        }
      })
      .finally(() => {
        if (live) {
          setLoadingContent(false)
        }
      })
    return () => {
      live = false
    }
  }, [isLocalHost, skill, t])

  if (!skill) {
    return null
  }

  const copyPath = async (): Promise<void> => {
    await window.api.ui.writeClipboardText(
      formatClipboardFilePath(skill.skillFilePath, ownerHostId)
    )
    toast.success(t('auto.components.skills.SkillRow.pathCopied', 'Path copied'))
  }

  const startEditing = (): void => {
    setDraft(content ?? '')
    setSaveError(null)
    setEditing(true)
  }

  const handleSave = async (): Promise<void> => {
    if (saving || !canEditInApp) {
      return
    }
    setSaving(true)
    setSaveError(null)
    try {
      const writeResult = await window.api.fs.writeFile({
        filePath: skill.skillFilePath,
        content: draft,
        access: { kind: 'user-file' }
      })
      if (writeResult && 'ok' in writeResult && writeResult.ok === false) {
        throw new Error(
          t('pelago.skills.saveConflictError', 'Could not save because this skill file changed on disk.')
        )
      }
      setContent(draft)
      setEditing(false)
      window.dispatchEvent(new Event(INSTALLED_AGENT_SKILLS_CHANGED_EVENT))
      onSaved?.(skill, draft)
      toast.success(t('pelago.skills.saveSuccess', 'Saved skill instructions.'))
    } catch (err: unknown) {
      setSaveError(
        err instanceof Error
          ? err.message
          : t('pelago.skills.saveFailed', 'Could not save skill instructions.')
      )
    } finally {
      setSaving(false)
    }
  }

  const agents = agentNames(skill, agentByRootPath)

  return (
    <Dialog open onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent className="max-w-2xl gap-0 overflow-hidden p-0" data-skill-detail-dialog="">
        {/* Why: pr-10 keeps the title clear of the dialog's own close button. */}
        <DialogHeader className="space-y-1 border-b border-border py-4 pr-10 pl-5">
          <div className="flex min-w-0 items-center gap-2">
            <DialogTitle className="min-w-0 break-words text-base">{skill.name}</DialogTitle>
            {!skill.installed ? (
              <Badge variant="outline" className="h-4 shrink-0 px-1 text-[10px]">
                {t('auto.components.skills.SkillsPage.35b9a724a0', 'Available')}
              </Badge>
            ) : null}
          </div>
          <DialogDescription className="text-xs">
            {sourceKindLabel(skill.sourceKind, t)}
            {' · '}
            {skill.sourceLabel}
          </DialogDescription>
        </DialogHeader>

        <div className="scrollbar-sleek max-h-[60vh] space-y-4 overflow-y-auto px-5 py-4">
          <p className="whitespace-pre-wrap text-sm leading-6">
            {skill.description ??
              t('auto.components.skills.SkillsPage.9963dff6d3', 'No description found.')}
          </p>

          {editing ? (
            <div className="space-y-2 border-t border-border pt-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-foreground">
                  {t('pelago.skills.editMarkdownLabel', 'Edit instructions')}
                </span>
              </div>
              <Textarea
                aria-label={t('pelago.skills.editMarkdownLabel', 'Edit instructions')}
                rows={12}
                value={draft}
                disabled={saving}
                onChange={(event) => setDraft(event.target.value)}
                className="min-h-48 font-mono text-xs leading-relaxed"
              />
              {saveError ? (
                <p role="alert" className="text-xs text-destructive">
                  {saveError}
                </p>
              ) : null}
            </div>
          ) : loadingContent ? (
            <div className="flex items-center gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
              <span>{t('pelago.skills.loadingMarkdown', 'Loading instructions…')}</span>
            </div>
          ) : content !== null ? (
            <div className="space-y-1.5 border-t border-border pt-3">
              <span className="text-xs font-medium text-muted-foreground" title="SKILL.md">
                {t('pelago.skills.instructionsHeading', 'Instructions')}
              </span>
              <pre className="scrollbar-sleek max-h-56 overflow-auto rounded-lg border border-border/70 bg-muted/25 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words text-foreground">
                {content}
              </pre>
            </div>
          ) : loadError ? (
            <p className="border-t border-border pt-3 text-xs text-muted-foreground">{loadError}</p>
          ) : null}

          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 border-t border-border pt-4 text-xs">
            {agents.length > 0 ? (
              <DetailRow label={t('auto.components.skills.SkillDetailDialog.agents', 'Used by')}>
                {agents.join(', ')}
              </DetailRow>
            ) : null}
            <DetailRow label={t('auto.components.skills.SkillDetailDialog.updated', 'Updated')}>
              {skill.updatedAt
                ? uiDateTimeFormat(UPDATED_OPTIONS, intlLocale).format(new Date(skill.updatedAt))
                : t('auto.components.skills.SkillRow.updatedUnknown', 'No date')}
            </DetailRow>
            <DetailRow label={t('auto.components.skills.SkillRow.detailPath', 'Path')}>
              {/* Use a labelled button so its tooltip cannot cover the path itself. */}
              <span className="flex min-w-0 items-start gap-2">
                <span className="min-w-0 flex-1 break-all font-mono">{skill.skillFilePath}</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  className="-my-1 shrink-0 text-muted-foreground"
                  onClick={() => void copyPath()}
                >
                  <ClipboardCopy />
                  {t('auto.components.skills.SkillDetailDialog.copy', 'Copy')}
                </Button>
              </span>
            </DetailRow>
          </dl>
        </div>

        <DialogFooter className="border-t border-border px-5 py-3">
          {editing ? (
            <>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={saving}
                onClick={() => {
                  setEditing(false)
                  setSaveError(null)
                }}
              >
                {t('pelago.common.cancel', 'Cancel')}
              </Button>
              <Button type="button" size="sm" disabled={saving} onClick={() => void handleSave()}>
                {saving ? (
                  <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Save className="size-3.5" aria-hidden="true" />
                )}
                {t('pelago.skills.saveMarkdownAction', 'Save instructions')}
              </Button>
            </>
          ) : (
            <>
              <Button type="button" variant="ghost" size="sm" onClick={onReveal}>
                <FolderOpen className="size-3.5" />
                {t('auto.components.skills.SkillsPage.dc4c3328ee', 'Reveal file')}
              </Button>
              {onDelete ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="pointer-events-auto mr-auto inline-flex">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="text-destructive hover:text-destructive"
                        disabled={!deletable}
                        onClick={onDelete}
                      >
                        <Trash2 className="size-3.5" />
                        {t('auto.components.skills.SkillRow.deleteSkill', 'Delete…')}
                      </Button>
                    </span>
                  </TooltipTrigger>
                  {deleteDisabledReason && !deletable ? (
                    <TooltipContent side="top" sideOffset={4}>
                      {deleteDisabledReason}
                    </TooltipContent>
                  ) : null}
                </Tooltip>
              ) : (
                <span className="mr-auto" />
              )}
              {canEditInApp ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={loadingContent}
                  onClick={startEditing}
                >
                  <Pencil className="size-3.5" aria-hidden="true" />
                  {t('pelago.skills.editMarkdownAction', 'Edit instructions')}
                </Button>
              ) : null}
              {onShare ? (
                <Button type="button" size="sm" disabled={!shareable} onClick={onShare}>
                  <Share2 className="size-3.5" />
                  {t('auto.components.skills.SkillCard.d25a1b8ae6', 'Share skill')}
                </Button>
              ) : null}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
