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
import { translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { joinPath } from '@/lib/path'
import { useAppStore } from '@/store/index'
import {
  getRepoRoutingConnectionId,
  LOCAL_EXECUTION_HOST_ID
} from '../../../../../shared/execution-host/execution-host'

const MAX_SKILL_SLUG_LENGTH = 64

export function toLocalSkillSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_SKILL_SLUG_LENGTH)
}

export function buildLocalSkillMarkdown(input: {
  slug: string
  name: string
  description: string
  instructions: string
}): string {
  const safeName = (input.name.trim() || input.slug).replace(/[\r\n]+/g, ' ')
  const safeDesc = input.description.trim().replace(/[\r\n]+/g, ' ')
  const body =
    input.instructions.trim() ||
    `# ${safeName}\n\nDescribe when to activate this skill and the exact steps the agent should follow.\n`
  return [
    '---',
    `name: ${JSON.stringify(safeName)}`,
    `description: ${JSON.stringify(safeDesc || `Local Pelago skill for ${safeName}`)}`,
    '---',
    '',
    body,
    ''
  ].join('\n')
}

export async function openLocalSkillsFolder(folderPath: string): Promise<boolean> {
  const trimmed = folderPath.trim()
  if (!trimmed) {
    return false
  }
  try {
    if (window.api?.shell?.openInFileManager) {
      const result = await window.api.shell.openInFileManager(trimmed, LOCAL_EXECUTION_HOST_ID)
      if (result.ok) {
        return true
      }
    } else if (window.api?.shell?.openPath) {
      await window.api.shell.openPath(trimmed, LOCAL_EXECUTION_HOST_ID)
      return true
    }
    toast.error(
      translate(
        'pelago.skills.openFolderFailed',
        'Could not open the skills folder on this machine.'
      )
    )
    return false
  } catch (error: unknown) {
    toast.error(
      error instanceof Error
        ? error.message
        : translate(
            'pelago.skills.openFolderFailed',
            'Could not open the skills folder on this machine.'
          )
    )
    return false
  }
}

async function ensureDirectoryExists(dirPath: string): Promise<void> {
  try {
    await window.api.fs.createDir({ dirPath })
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase()
    if (!message.includes('exist')) {
      throw error
    }
  }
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

  const [scope, setScope] = useState<'project' | 'shared'>(
    defaultScope === 'project' && localRepos.length > 0 ? 'project' : 'shared'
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
    setScope(defaultScope === 'project' && localRepos.length > 0 ? 'project' : 'shared')
    setSelectedRepoId((current) =>
      localRepos.some((repo) => repo.id === current) ? current : (localRepos[0]?.id ?? '')
    )
    setError(null)
  }, [defaultScope, localRepos, open])

  const effectiveSlug = toLocalSkillSlug(customSlug || name)
  const selectedRepo = localRepos.find((repo) => repo.id === selectedRepoId) ?? localRepos[0] ?? null
  const canCreate = Boolean(
    !creating && effectiveSlug && (scope === 'shared' || selectedRepo !== null)
  )

  const finishSuccess = (skillFilePath: string, folderToReveal: string): void => {
    window.dispatchEvent(new Event(INSTALLED_AGENT_SKILLS_CHANGED_EVENT))
    onCreated?.(skillFilePath)
    toast.success(
      t('pelago.skills.createLocalSuccess', 'Created local skill "{{slug}}".', {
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
        const agentsDir = joinPath(selectedRepo.path, '.agents')
        const skillsRoot = joinPath(agentsDir, 'skills')
        const skillDir = joinPath(skillsRoot, effectiveSlug)
        await ensureDirectoryExists(agentsDir)
        await ensureDirectoryExists(skillsRoot)
        await ensureDirectoryExists(skillDir)
        const skillFilePath = joinPath(skillDir, 'SKILL.md')
        await window.api.fs.writeFile({ filePath: skillFilePath, content })
        finishSuccess(skillFilePath, skillDir)
        return
      }

      // Shared pool / custom folder: let the user pick or create the target folder via the OS dialog, then write SKILL.md safely.
      const pickedDir = await window.api.shell.pickDirectory({
        defaultPath: sharedSkillsDir ?? undefined
      })
      if (!pickedDir) {
        return
      }
      const skillFilePath = joinPath(pickedDir, 'SKILL.md')
      await window.api.fs.writeFile({
        filePath: skillFilePath,
        content,
        access: { kind: 'user-file' }
      })
      finishSuccess(skillFilePath, pickedDir)
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : t('pelago.skills.createLocalError', 'Could not create the local skill.')
      )
    } finally {
      setCreating(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !creating && onOpenChange(next)}>
      <DialogContent className="sm:max-w-lg" data-pelago-create-local-skill-dialog="">
        <DialogHeader>
          <DialogTitle>{t('pelago.skills.createLocalTitle', 'Create Local Skill')}</DialogTitle>
          <DialogDescription>
            {t(
              'pelago.skills.createLocalDesc',
              'Author a local SKILL.md playbook for your project or Pelago team shared skills pool.'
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
                  onClick={() => setScope('project')}
                  disabled={creating}
                >
                  {t('pelago.skills.destinationProject', 'Project (.agents/skills)')}
                </Button>
              ) : null}
              <Button
                type="button"
                size="xs"
                variant={scope === 'shared' ? 'default' : 'outline'}
                onClick={() => setScope('shared')}
                disabled={creating}
              >
                {t('pelago.skills.destinationShared', 'Shared Pool / Folder')}
              </Button>
              {sharedSkillsDir ? (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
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
            ) : (
              <p className="text-2xs text-muted-foreground">
                {sharedSkillsDir
                  ? t(
                      'pelago.skills.sharedFolderPickHint',
                      'You will choose or create a subfolder inside {{path}} to save SKILL.md.',
                      { path: sharedSkillsDir }
                    )
                  : t(
                      'pelago.skills.customFolderPickHint',
                      'You will choose or create a local folder to save SKILL.md.'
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
                {t('pelago.skills.skillSlugLabel', 'Folder slug')}
              </Label>
              <Input
                id={slugId}
                variant="code"
                value={customSlug}
                disabled={creating}
                onChange={(event) => setCustomSlug(event.target.value)}
                placeholder={effectiveSlug || 'release-checklist'}
              />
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
                'When should agents invoke this skill?'
              )}
            />
          </div>

          <div className="space-y-1">
            <Label htmlFor={bodyId} className="text-xs">
              {t('pelago.skills.skillInstructionsLabel', 'Instructions (SKILL.md)')}
            </Label>
            <Textarea
              id={bodyId}
              rows={5}
              value={instructions}
              disabled={creating}
              onChange={(event) => setInstructions(event.target.value)}
              placeholder={t(
                'pelago.skills.skillInstructionsPlaceholder',
                'Step-by-step instructions, commands, or checklists for agents...'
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
              {scope === 'project'
                ? t('pelago.skills.createSkillAction', 'Create SKILL.md')
                : t('pelago.skills.pickFolderAndCreate', 'Choose Folder & Create')}
            </span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
