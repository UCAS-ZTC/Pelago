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
    key: 'contactOwner',
    labelKey: 'ztc.org.edit.authContactOwner',
    fallback: 'Turn to you directly (others go through their manager)'
  },
  {
    key: 'manageSharedHub',
    labelKey: 'ztc.org.edit.authManageSharedHub',
    fallback: 'Change what all employees share (instructions, defaults, memory)'
  },
  {
    key: 'manageEventRules',
    labelKey: 'ztc.org.edit.authManageEventRules',
    fallback: 'Change the rules in Event Links'
  },
  {
    key: 'manageSubordinates',
    labelKey: 'ztc.org.edit.authManageSubordinates',
    fallback: 'Set up their team members and give them tasks'
  },
  {
    key: 'allowShellEventRules',
    labelKey: 'ztc.org.edit.authAllowShell',
    fallback: 'Create rules that run commands on this computer'
  },
  {
    key: 'allowAutoCreateSubordinates',
    labelKey: 'ztc.org.edit.authAllowAutoCreate',
    fallback: 'Hire new team members without asking'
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
        {t('ztc.org.edit.authorityTitle', 'What this employee may do')}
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
