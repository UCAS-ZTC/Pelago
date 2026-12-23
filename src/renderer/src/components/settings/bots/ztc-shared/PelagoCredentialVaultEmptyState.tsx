// Full-height empty, loading, and filter chrome for PelagoCredentialVaultTab.
import { KeyRound, Loader2, Plus, Search } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  PELAGO_VAULT_CATEGORIES,
  type PelagoVaultCategory
} from '../../../../../../shared/ztc-bots/pelago-credential-vault-guard'
import { vaultCategoryLabel } from './pelago-credential-vault-client'

export function PelagoCredentialVaultFilterBar({
  query,
  categoryFilter,
  onQueryChange,
  onCategoryChange
}: {
  query: string
  categoryFilter: PelagoVaultCategory | 'all'
  onQueryChange: (next: string) => void
  onCategoryChange: (next: PelagoVaultCategory | 'all') => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative min-w-44 flex-1">
        <Search
          className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
          aria-hidden
        />
        <Input
          density="compact"
          inset="leadingIcon"
          aria-label={t('pelago.vault.searchPlaceholder', 'Search credentials, aliases, services, allowed hosts…')}
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder={t('pelago.vault.searchPlaceholder', 'Search credentials, aliases, services, allowed hosts…')}
        />
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <button
          type="button"
          aria-pressed={categoryFilter === 'all'}
          onClick={() => onCategoryChange('all')}
          className={cn(
            'rounded-md px-2 py-1 text-2xs font-medium transition-colors',
            categoryFilter === 'all'
              ? 'bg-accent text-accent-foreground'
              : 'text-muted-foreground hover:bg-accent/50'
          )}
        >
          {t('bots.templates.allCategories', 'All')}
        </button>
        {PELAGO_VAULT_CATEGORIES.map((cat) => (
          <button
            key={cat}
            type="button"
            aria-pressed={categoryFilter === cat}
            onClick={() => onCategoryChange(cat)}
            className={cn(
              'rounded-md px-2 py-1 text-2xs font-medium transition-colors',
              categoryFilter === cat
                ? 'bg-accent text-accent-foreground'
                : 'text-muted-foreground hover:bg-accent/50'
            )}
          >
            {vaultCategoryLabel(cat, t)}
          </button>
        ))}
      </div>
    </div>
  )
}

export function PelagoCredentialVaultLoadingState(): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex min-h-[18rem] flex-1 items-center justify-center gap-2 rounded-xl border border-border/80 bg-card px-4 py-12 text-xs text-muted-foreground pelago-surface-card">
      <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden />
      <span>{t('pelago.vault.loading', 'Unlocking local vault…')}</span>
    </div>
  )
}

export function PelagoCredentialVaultEmptyState({
  filtered,
  canAdd,
  onAdd,
  onResetFilters
}: {
  filtered: boolean
  canAdd: boolean
  onAdd: () => void
  onResetFilters?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex min-h-[18rem] flex-1 flex-col items-center justify-center gap-3.5 rounded-xl border border-border/80 bg-card px-6 py-12 text-center pelago-surface-card pelago-empty-stage">
      <div className="flex size-11 items-center justify-center rounded-2xl bg-primary/10 text-primary ring-1 ring-primary/15">
        <KeyRound className="size-5" aria-hidden />
      </div>
      <p className="text-sm font-semibold text-foreground">
        {filtered
          ? t('pelago.vault.emptyFiltered', 'No matching credentials found.')
          : t('pelago.vault.emptyTitle', 'No saved credentials yet')}
      </p>
      {filtered ? (
        onResetFilters ? (
          <Button type="button" size="xs" variant="outline" onClick={onResetFilters}>
            {t('pelago.briefing.filterReset', 'Reset')}
          </Button>
        ) : null
      ) : (
        <>
          <p className="max-w-[48ch] text-xs leading-relaxed text-muted-foreground">
            {t(
              'pelago.vault.emptyDesc',
              'Store enterprise API tokens, OAuth2 apps, and service credentials locally with OS encryption. Use quick templates for GitHub, Linear, Notion, or Feishu Open Platform and grant authorized employees zero-plaintext proxy access.'
            )}
          </p>
          <div className="flex flex-wrap justify-center gap-1.5 pt-1">
            <Badge variant="secondary">
              {t('pelago.shared.vault.guardKeychain', 'OS Keychain sealed')}
            </Badge>
            <Badge variant="secondary">
              {t('pelago.shared.vault.guardMetadata', 'Metadata-only bot ACL')}
            </Badge>
            <Badge variant="secondary">
              {t('pelago.shared.vault.guardNoPayment', 'Payment data blocked')}
            </Badge>
          </div>
          {canAdd ? (
            <Button type="button" size="sm" className="mt-1" onClick={onAdd}>
              <Plus className="size-3.5" aria-hidden />
              <span>{t('pelago.vault.addBtn', 'Add Credential')}</span>
            </Button>
          ) : null}
        </>
      )}
    </div>
  )
}
