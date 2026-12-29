// Who may use an entry of the Pelago Credential Vault.
import { useMemo, useState } from 'react'
import { Search, X } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../../../shared/bot-types'
import type { PelagoVaultVisibility } from '../../../../../../shared/ztc-bots/pelago-credential-vault-guard'
import type { PelagoDepartmentRecord } from '../../../../../../shared/ztc-bots/pelago-department-schema'

export function PelagoCredentialVaultAclPicker({
  visibility,
  departments,
  bots,
  deptIds,
  botIds,
  withoutPrivate = false,
  onVisibilityChange,
  onToggleDept,
  onToggleBot
}: {
  visibility: PelagoVaultVisibility
  departments: readonly PelagoDepartmentRecord[]
  bots: readonly Bot[]
  deptIds: readonly string[]
  botIds: readonly string[]
  /** For what only makes sense shared. */
  withoutPrivate?: boolean
  onVisibilityChange: (next: PelagoVaultVisibility) => void
  onToggleDept: (deptId: string) => void
  onToggleBot: (botId: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [aclSearch, setAclSearch] = useState('')
  const q = aclSearch.trim().toLowerCase()
  const filteredDepts = useMemo(
    () => (q ? departments.filter((d) => d.name.toLowerCase().includes(q)) : departments),
    [departments, q]
  )
  const filteredBots = useMemo(
    () => (q ? bots.filter((b) => b.name.toLowerCase().includes(q)) : bots),
    [bots, q]
  )

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border/80 bg-muted/15 p-3">
      <div className="flex flex-col gap-1">
        <Label htmlFor="vault-visibility">
          {t('pelago.vault.visibilityLabel', 'Who Can Use This')}
        </Label>
        <Select
          value={visibility}
          onValueChange={(v) => {
            setAclSearch('')
            onVisibilityChange(v as PelagoVaultVisibility)
          }}
        >
          <SelectTrigger id="vault-visibility" className="w-full" size="sm" density="compact">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {withoutPrivate ? null : (
              <SelectItem value="owner_only">
                {t('pelago.vault.visOwnerOnly', 'Private (Hidden from all employees)')}
              </SelectItem>
            )}
            <SelectItem value="all_bots">
              {t('pelago.vault.visAllBots', 'All employees (also those hired later)')}
            </SelectItem>
            <SelectItem value="departments">
              {t('pelago.vault.visDepartments', 'Specific Departments (Password hidden)')}
            </SelectItem>
            <SelectItem value="bots">
              {t('pelago.vault.visBots', 'Specific Employees (Password hidden)')}
            </SelectItem>
          </SelectContent>
        </Select>
      </div>

      {visibility === 'departments' || visibility === 'bots' ? (
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 size-3 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            density="compact"
            inset="leadingIcon"
            adornment="trailing"
            value={aclSearch}
            onChange={(e) => setAclSearch(e.target.value)}
            placeholder={
              visibility === 'departments'
                ? t('pelago.vault.searchDeptsPlaceholder', 'Filter departments…')
                : t('pelago.vault.searchBotsPlaceholder', 'Filter employees…')
            }
            aria-label={
              visibility === 'departments'
                ? t('pelago.vault.searchDeptsPlaceholder', 'Filter departments…')
                : t('pelago.vault.searchBotsPlaceholder', 'Filter employees…')
            }
          />
          {aclSearch ? (
            <button
              type="button"
              aria-label={t('pelago.briefing.filterClearSearch', 'Clear search')}
              onClick={() => setAclSearch('')}
              className="absolute top-1/2 right-1.5 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            >
              <X className="size-3" aria-hidden />
            </button>
          ) : null}
        </div>
      ) : null}

      {visibility === 'departments' ? (
        <div className="scrollbar-sleek flex max-h-48 flex-wrap gap-1.5 overflow-y-auto pr-1">
          {filteredDepts.length === 0 ? (
            <span className="text-2xs text-muted-foreground">
              {departments.length === 0
                ? t('pelago.vault.noDepts', 'No departments created yet.')
                : t('pelago.vault.noAclMatches', 'No matching items.')}
            </span>
          ) : (
            filteredDepts.map((dept) => {
              const picked = deptIds.includes(dept.deptId)
              return (
                <button
                  key={dept.deptId}
                  type="button"
                  aria-pressed={picked}
                  onClick={() => onToggleDept(dept.deptId)}
                  className={cn(
                    'max-w-full truncate rounded-md border px-2 py-1 text-2xs transition-colors',
                    picked
                      ? 'border-primary/60 bg-primary/10 font-medium text-foreground'
                      : 'border-border bg-card text-muted-foreground hover:bg-accent'
                  )}
                >
                  {dept.name}
                </button>
              )
            })
          )}
        </div>
      ) : null}

      {visibility === 'bots' ? (
        <div className="scrollbar-sleek flex max-h-48 flex-wrap gap-1.5 overflow-y-auto pr-1">
          {filteredBots.length === 0 ? (
            <span className="text-2xs text-muted-foreground">
              {bots.length === 0
                ? t('pelago.vault.noBots', 'No employees created yet.')
                : t('pelago.vault.noAclMatches', 'No matching items.')}
            </span>
          ) : (
            filteredBots.map((bot) => {
              const picked = botIds.includes(bot.id)
              return (
                <button
                  key={bot.id}
                  type="button"
                  aria-pressed={picked}
                  onClick={() => onToggleBot(bot.id)}
                  className={cn(
                    'max-w-full truncate rounded-md border px-2 py-1 text-2xs transition-colors',
                    picked
                      ? 'border-primary/60 bg-primary/10 font-medium text-foreground'
                      : 'border-border bg-card text-muted-foreground hover:bg-accent'
                  )}
                >
                  {bot.name}
                </button>
              )
            })
          )}
        </div>
      ) : null}
    </div>
  )
}
