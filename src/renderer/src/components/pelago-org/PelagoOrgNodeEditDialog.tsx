// Dialog for editing a Bot's org title, department, and Owner-only authority overrides.
import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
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
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import { effectiveBotAuthority } from '../../../../shared/ztc-bots/pelago-org-authority'
import type {
  PelagoBotAuthority,
  PelagoGovernancePolicy
} from '../../../../shared/ztc-bots/pelago-org-schema'
import type { OrgTreeNode } from '../../../../shared/ztc-bots/pelago-org-tree'
import { assignPelagoBotOrg, type PelagoOrgRpcTarget } from './pelago-org-client'

type AuthorityKey = keyof PelagoBotAuthority

const AUTHORITY_ITEMS: readonly { key: AuthorityKey; labelKey: string; fallback: string }[] = [
  {
    key: 'manageSharedHub',
    labelKey: 'ztc.org.edit.authManageSharedHub',
    fallback: 'Manage Team Shared Hub (SOUL, defaults, memory)'
  },
  {
    key: 'manageEventRules',
    labelKey: 'ztc.org.edit.authManageEventRules',
    fallback: 'Manage global Event Engine rules'
  },
  {
    key: 'manageSubordinates',
    labelKey: 'ztc.org.edit.authManageSubordinates',
    fallback: 'Configure & dispatch to subordinate bots'
  },
  {
    key: 'allowShellEventRules',
    labelKey: 'ztc.org.edit.authAllowShell',
    fallback: 'Create shell `run_command` event rules directly'
  },
  {
    key: 'allowAutoCreateSubordinates',
    labelKey: 'ztc.org.edit.authAllowAutoCreate',
    fallback: 'Create subordinate bots automatically'
  }
]

export function PelagoOrgNodeEditDialog({
  node,
  policy,
  target,
  onClose,
  onSaved
}: {
  node: OrgTreeNode | null
  policy: PelagoGovernancePolicy
  target: PelagoOrgRpcTarget
  onClose: () => void
  onSaved: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const [title, setTitle] = useState('')
  const [department, setDepartment] = useState('')
  const [authority, setAuthority] = useState<PelagoBotAuthority>({})
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (node) {
      setTitle(node.org.title ?? '')
      setDepartment(node.org.department ?? '')
      setAuthority({ ...node.org.authority })
    }
  }, [node])

  const roleDefaults = node ? effectiveBotAuthority({ org: { role: node.org.role } }, policy) : null

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!node) {
      return
    }
    setSaving(true)
    await runWithFinally(
      async () => {
        try {
          const cleanedAuth: PelagoBotAuthority = {}
          for (const item of AUTHORITY_ITEMS) {
            if (authority[item.key] !== undefined) {
              cleanedAuth[item.key] = authority[item.key]
            }
          }
          await assignPelagoBotOrg(
            {
              botId: node.botId,
              title: title.trim() || null,
              department: department.trim() || null,
              authority: Object.keys(cleanedAuth).length > 0 ? cleanedAuth : null
            },
            target
          )
          toast.success(t('ztc.org.edit.saved', 'Organization profile updated.'))
          onClose()
          await onSaved()
        } catch (err) {
          toast.error(
            err instanceof Error ? err.message : t('ztc.org.assignFailed', 'Failed to update org.')
          )
        }
      },
      () => setSaving(false)
    )
  }

  return (
    <Dialog open={node !== null} onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent size="form" busy={saving}>
        <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-3">
          <DialogHeader>
            <DialogTitle>
              {t('ztc.org.edit.title', 'Organization Settings · {{name}}', {
                name: node?.name ?? ''
              })}
            </DialogTitle>
            <DialogDescription>
              {t(
                'ztc.org.edit.desc',
                'Set title, department, and optional Owner-only governance authority overrides.'
              )}
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <Label htmlFor="pelago-org-title">
                {t('ztc.org.edit.titleLabel', 'Title (optional)')}
              </Label>
              <Input
                id="pelago-org-title"
                autoFocus
                density="compact"
                maxLength={48}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={t(
                  'ztc.org.edit.titlePlaceholder',
                  'e.g. Chief of Staff / Frontend Lead'
                )}
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="pelago-org-dept">
                {t('ztc.org.edit.departmentLabel', 'Department (optional)')}
              </Label>
              <Input
                id="pelago-org-dept"
                density="compact"
                maxLength={48}
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                placeholder={t('ztc.org.edit.departmentPlaceholder', 'e.g. Engineering / Ops')}
              />
            </div>
          </div>

          <div className="flex flex-col gap-2 rounded-lg border border-border/70 bg-muted/15 p-3">
            <div>
              <div className="text-xs font-medium text-foreground">
                {t('ztc.org.edit.authorityTitle', 'Fine-Grained Governance Authority')}
              </div>
              <div className="text-2xs text-muted-foreground">
                {t(
                  'ztc.org.edit.authorityDesc',
                  'Inherits from role + Mode A/B/C by default. Toggle to explicitly override for this bot.'
                )}
              </div>
            </div>
            {AUTHORITY_ITEMS.map((item) => {
              const inherited = Boolean(roleDefaults?.[item.key])
              const effective = authority[item.key] ?? inherited
              return (
                <div key={item.key} className="flex items-center justify-between gap-3 py-0.5">
                  <span className="text-xs text-foreground">{t(item.labelKey, item.fallback)}</span>
                  <Switch
                    checked={effective}
                    disabled={saving}
                    aria-label={t(item.labelKey, item.fallback)}
                    onCheckedChange={(checked) =>
                      setAuthority((prev) => ({
                        ...prev,
                        [item.key]: checked === inherited ? undefined : checked
                      }))
                    }
                  />
                </div>
              )
            })}
          </div>

          <DialogFooter>
            <Button type="button" variant="ghost" disabled={saving} onClick={onClose}>
              {t('ztc.cards.cancel', 'Cancel')}
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? <Loader2 className="size-3.5 animate-spin" /> : null}
              <span>{t('ztc.org.edit.save', 'Save')}</span>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
