// Local SKILL.md creator dialog for standalone Pelago users (project `.agents/skills` or shared skills folder).
import { useEffect, useId, useMemo, useState } from 'react'
import { FolderOpen, Loader2, Plus } from 'lucide-react'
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
import { Textarea } from '@/components/ui/textarea'
import { INSTALLED_AGENT_SKILLS_CHANGED_EVENT } from '@/hooks/skills/discovery/installed-agent-skills-change-event'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { getRepoRoutingConnectionId } from '../../../../../shared/execution-host/execution-host'
import {
  buildLocalSkillMarkdown,
  deriveLocalSkillSlug,
  openLocalSkillsFolder,
  toLocalSkillSlug,
  writeDirectSharedPoolSkill,
  writeProjectLocalSkill,
  writeSharedOrCustomLocalSkill
} from './local-skill-creation-io'

export { buildLocalSkillMarkdown, deriveLocalSkillSlug, openLocalSkillsFolder, toLocalSkillSlug }

type LocalSkillScope = 'project' | 'shared' | 'custom'

function resolveInitialScope(
  defaultScope: 'project' | 'shared',
  hasLocalRepos: boolean,
  hasSharedSkillsDir: boolean
): LocalSkillScope {
  if (defaultScope === 'project' && hasLocalRepos) {
    return 'project'
  }
  return hasSharedSkillsDir ? 'shared' : 'custom'
}

export function CreateLocalSkillDialog({
  open,
  onOpenChange,
  sharedSkillsDir,
  defaultScope = 'project',
  onCreated
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  sharedSkillsDir?: string | null
  defaultScope?: 'project' | 'shared'
  onCreated?: (skillFilePath: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const nameId = useId()
  const slugId = useId()
  const descId = useId()
  const bodyId = useId()
  const repos = useAppStore((s) => s.repos)
  const localRepos = useMemo(
    () => repos.filter((repo) => !getRepoRoutingConnectionId(repo)),
    [repos]
  )

  const hasSharedSkillsDir = Boolean(sharedSkillsDir?.trim())
  const [scope, setScope] = useState<LocalSkillScope>(() =>
    resolveInitialScope(defaultScope, localRepos.length > 0, hasSharedSkillsDir)
  )
  const [selectedRepoId, setSelectedRepoId] = useState<string>(localRepos[0]?.id ?? '')
  const [name, setName] = useState('')
  const [customSlug, setCustomSlug] = useState('')
  const [description, setDescription] = useState('')
  const [instructions, setInstructions] = useState('')
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) {
      return
    }
    setScope(resolveInitialScope(defaultScope, localRepos.length > 0, hasSharedSkillsDir))
    setSelectedRepoId((current) =>
      localRepos.some((repo) => repo.id === current) ? current : (localRepos[0]?.id ?? '')
    )
    setError(null)
  }, [defaultScope, hasSharedSkillsDir, localRepos, open])

  const { slug: effectiveSlug, usedFallback: usingAutoFallbackSlug } = deriveLocalSkillSlug(
    name,
    customSlug
  )
  const invalidCustomSlug = customSlug.trim().length > 0 && !effectiveSlug
  const selectedRepo =
    localRepos.find((repo) => repo.id === selectedRepoId) ?? localRepos[0] ?? null
  const canCreate = Boolean(
    !creating &&
      effectiveSlug &&
      (scope === 'custom' ||
        (scope === 'shared' && hasSharedSkillsDir) ||
        (scope === 'project' && selectedRepo !== null))
  )

  const finishSuccess = (skillFilePath: string, folderToReveal: string): void => {
    window.dispatchEvent(new Event(INSTALLED_AGENT_SKILLS_CHANGED_EVENT))
    onCreated?.(skillFilePath)
    toast.success(
      t('pelago.skills.createLocalSuccess', 'Created skill "{{slug}}".', {
        slug: effectiveSlug
      }),
      {
        action: {
          label: t('pelago.skills.openFolder', 'Open Folder'),
          onClick: () => void openLocalSkillsFolder(folderToReveal)
        }
      }
    )
    setName('')
    setCustomSlug('')
    setDescription('')
    setInstructions('')
    setError(null)
    onOpenChange(false)
  }

  const handleCreate = async (): Promise<void> => {
    if (!canCreate) {
      return
    }
    setCreating(true)
    setError(null)
    try {
      const content = buildLocalSkillMarkdown({
        slug: effectiveSlug,
        name,
        description,
        instructions
      })
      if (scope === 'project' && selectedRepo) {
        const result = await writeProjectLocalSkill({
          repoPath: selectedRepo.path,
          slug: effectiveSlug,
          content
        })
        finishSuccess(result.skillFilePath, result.folderToReveal)
        return
      }

      if (scope === 'shared' && sharedSkillsDir?.trim()) {
        const result = await writeDirectSharedPoolSkill({
          sharedSkillsDir: sharedSkillsDir.trim(),
          slug: effectiveSlug,
          content
        })
        finishSuccess(result.skillFilePath, result.folderToReveal)
        return
      }

      const pickedDir = await window.api.shell.pickDirectory({
        defaultPath: sharedSkillsDir ?? undefined
      })
      if (!pickedDir) {
        return
      }
      const result = await writeSharedOrCustomLocalSkill({
        pickedDir,
        sharedSkillsDir,
        slug: effectiveSlug,
        content
      })
      finishSuccess(result.skillFilePath, result.folderToReveal)
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : t('pelago.skills.createLocalError', 'Could not create this skill.')
      )
    } finally {
      setCreating(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !creating && onOpenChange(next)}>
      <DialogContent className="sm:max-w-lg" data-pelago-create-local-skill-dialog="">
        <DialogHeader>
          <DialogTitle>{t('pelago.skills.createLocalTitle', 'New Skill')}</DialogTitle>
          <DialogDescription>
            {t(
              'pelago.skills.createLocalDesc',
              'Write a set of step-by-step instructions so employees know how to handle this kind of work.'
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label className="text-xs">
              {t('pelago.skills.createLocalDestination', 'Destination')}
            </Label>
            <div className="flex flex-wrap gap-2">
              {localRepos.length > 0 ? (
                <Button
                  type="button"
                  size="xs"
                  variant={scope === 'project' ? 'default' : 'outline'}
                  title=".agents/skills"
                  onClick={() => setScope('project')}
                  disabled={creating}
                >
                  {t('pelago.skills.destinationProject', 'Project')}
                </Button>
              ) : null}
              {hasSharedSkillsDir ? (
                <Button
                  type="button"
                  size="xs"
                  variant={scope === 'shared' ? 'default' : 'outline'}
                  title={sharedSkillsDir ?? undefined}
                  onClick={() => setScope('shared')}
                  disabled={creating}
                >
                  {t('pelago.skills.destinationSharedPool', 'Company Shared')}
                </Button>
              ) : null}
              <Button
                type="button"
                size="xs"
                variant={scope === 'custom' ? 'default' : 'outline'}
                onClick={() => setScope('custom')}
                disabled={creating}
              >
                {t('pelago.skills.destinationCustomFolder', 'Custom Folder…')}
              </Button>
              {sharedSkillsDir ? (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  title={sharedSkillsDir}
                  onClick={() => void openLocalSkillsFolder(sharedSkillsDir)}
                  disabled={creating}
                >
                  <FolderOpen className="size-3.5" aria-hidden="true" />
                  <span>{t('pelago.skills.openSharedFolder', 'Open Shared Folder')}</span>
                </Button>
              ) : null}
            </div>
            {scope === 'project' && localRepos.length > 0 ? (
              <Select
                value={selectedRepo?.id ?? ''}
                onValueChange={setSelectedRepoId}
                disabled={creating}
              >
                <SelectTrigger size="sm" aria-label={t('pelago.skills.selectProject', 'Project')}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {localRepos.map((repo) => (
                    <SelectItem key={repo.id} value={repo.id}>
                      {repo.displayName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : scope === 'shared' && sharedSkillsDir ? (
              <p
                className="text-2xs text-muted-foreground"
                title={`${sharedSkillsDir}/${effectiveSlug || 'my-skill'}/SKILL.md`}
              >
                {t(
                  'pelago.skills.sharedPoolDirectHint',
                  'Saved to the company shared folder and available to all employees right away.'
                )}
              </p>
            ) : (
              <p className="text-2xs text-muted-foreground">
                {t(
                  'pelago.skills.customFolderPickHint',
                  'Next, choose or create a folder to save this skill.'
                )}
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor={nameId} className="text-xs">
                {t('pelago.skills.skillNameLabel', 'Skill name')}
              </Label>
              <Input
                id={nameId}
                value={name}
                disabled={creating}
                onChange={(event) => setName(event.target.value)}
                placeholder={t('pelago.skills.skillNamePlaceholder', 'Release Checklist')}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor={slugId} className="text-xs">
                {t('pelago.skills.skillSlugLabel', 'Folder name')}
              </Label>
              <Input
                id={slugId}
                variant="code"
                value={customSlug}
                disabled={creating}
                onChange={(event) => setCustomSlug(event.target.value)}
                placeholder={effectiveSlug || 'release-checklist'}
              />
              {usingAutoFallbackSlug ? (
                <p className="text-2xs text-muted-foreground">
                  {t(
                    'pelago.skills.autoAsciiSlugHint',
                    'Auto-generated folder name "{{slug}}". You can change it above.',
                    { slug: effectiveSlug }
                  )}
                </p>
              ) : invalidCustomSlug ? (
                <p className="text-2xs text-destructive">
                  {t(
                    'pelago.skills.invalidSlugHint',
                    'Use lowercase letters, numbers, or hyphens (e.g. release-check).'
                  )}
                </p>
              ) : null}
            </div>
          </div>

          <div className="space-y-1">
            <Label htmlFor={descId} className="text-xs">
              {t('pelago.skills.skillDescLabel', 'Short description')}
            </Label>
            <Input
              id={descId}
              value={description}
              disabled={creating}
              onChange={(event) => setDescription(event.target.value)}
              placeholder={t(
                'pelago.skills.skillDescPlaceholder',
                'When should employees use this skill?'
              )}
            />
          </div>

          <div className="space-y-1">
            <Label htmlFor={bodyId} className="text-xs">
              {t('pelago.skills.skillInstructionsLabel', 'Instructions')}
            </Label>
            <Textarea
              id={bodyId}
              rows={5}
              value={instructions}
              disabled={creating}
              onChange={(event) => setInstructions(event.target.value)}
              placeholder={t(
                'pelago.skills.skillInstructionsPlaceholder',
                'Step-by-step instructions, commands, or checklists for employees...'
              )}
              className="font-mono text-xs"
            />
          </div>

          {error ? (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          ) : null}
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={creating}
            onClick={() => onOpenChange(false)}
          >
            {t('pelago.common.cancel', 'Cancel')}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={!canCreate}
            onClick={() => void handleCreate()}
          >
            {creating ? (
              <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Plus className="size-3.5" aria-hidden="true" />
            )}
            <span>
              {scope === 'custom'
                ? t('pelago.skills.pickFolderAndCreate', 'Choose Folder & Create')
                : t('pelago.skills.createSkillAction', 'Create Skill')}
            </span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
