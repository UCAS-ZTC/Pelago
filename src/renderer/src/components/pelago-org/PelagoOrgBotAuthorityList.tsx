// Shared fine-grained governance authority switch list for Bot Inspector.
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoBotAuthority } from '../../../../shared/ztc-bots/pelago-org-schema'

export const PELAGO_AUTHORITY_ITEMS: readonly {
  key: keyof PelagoBotAuthority
  labelKey: string
  fallback: string
}[] = [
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

export function cleanBotAuthorityOverrides(authority: PelagoBotAuthority): PelagoBotAuthority {
  const cleaned: PelagoBotAuthority = {}
  for (const item of PELAGO_AUTHORITY_ITEMS) {
    if (authority[item.key] !== undefined) {
      cleaned[item.key] = authority[item.key]
    }
  }
  return cleaned
}

export function PelagoOrgBotAuthorityList({
  authority,
  roleDefaults,
  disabled,
  onChange
}: {
  authority: PelagoBotAuthority
  roleDefaults: PelagoBotAuthority
  disabled: boolean
  onChange: (key: keyof PelagoBotAuthority, value: boolean | undefined) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border/70 bg-muted/15 p-3">
      <div className="text-xs font-medium text-foreground">
        {t('ztc.org.edit.authorityTitle', 'Fine-Grained Governance Authority')}
      </div>
      {PELAGO_AUTHORITY_ITEMS.map((item) => {
        const inherited = Boolean(roleDefaults[item.key])
        const checked = authority[item.key] ?? inherited
        const switchId = `pelago-insp-auth-${item.key}`
        return (
          <div key={item.key} className="flex items-center justify-between gap-2 py-0.5">
            <Label htmlFor={switchId} variant="control">
              {t(item.labelKey, item.fallback)}
            </Label>
            <Switch
              id={switchId}
              checked={checked}
              disabled={disabled}
              onCheckedChange={(next) => onChange(item.key, next === inherited ? undefined : next)}
            />
          </div>
        )
      })}
    </div>
  )
}
