// The bar above the list: search, kind, computer, the two records, and "Add a tool".
import { History, Plus, RefreshCw, Search, ShieldCheck } from 'lucide-react'
import { HostCombobox } from '@/components/host-picker/HostCombobox'
import { vaultCategoryLabel } from '@/components/settings/bots/ztc-shared/pelago-credential-vault-client'
import { usePelagoHostSelection } from '@/components/ztc-dashboard/use-pelago-host-selection'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { normalizeExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { PELAGO_VAULT_CATEGORIES } from '../../../../shared/ztc-bots/pelago-credential-vault-guard'
import { TOOLS_FILTERS, type ToolsFilter, type ToolsSearch } from './tools-list-rows'

export function ToolsBar({
  search,
  isOwn,
  isSealed,
  isChecking,
  isEmpty,
  onSearch,
  onCheck,
  onKeyRecord,
  onPermissions,
  onAdd
}: {
  search: ToolsSearch
  isOwn: boolean
  /** The vault can be opened, so its record can be read. */
  isSealed: boolean
  isChecking: boolean
  /** Nothing to search yet, and the one button for adding stands below. */
  isEmpty: boolean
  onSearch: (search: ToolsSearch) => void
  onCheck: () => void
  onKeyRecord: () => void
  onPermissions: () => void
  onAdd: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const { activeHost, hostOptions, setSelectedHostId } = usePelagoHostSelection()
  const searchWords = t('pelago.tools.search', 'Search by name or address')
  const checkWords = t('pelago.tools.checkAll', 'Check the connections')
  const filterWords: Record<ToolsFilter, string> = {
    all: t('pelago.tools.filter.all', 'All'),
    web_service: t('pelago.companyTool.kind.webService', 'Web service'),
    tool_server: t('pelago.companyTool.kind.toolServer', 'Tool server'),
    computer: t('pelago.companyTool.kind.computer', 'Server'),
    online: t('pelago.tools.kind.online', 'Online service'),
    logins: t('pelago.tools.filter.logins', 'Stored logins only')
  }
  return (
    <div className="flex flex-wrap items-center gap-3">
      {isEmpty ? null : (
        <>
          <div className="relative w-full min-w-44 @[46rem]/tools:w-[18.875rem] @[46rem]/tools:shrink">
            <Search
              className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              type="search"
              inset="leadingIcon"
              className="h-8.5"
              aria-label={searchWords}
              placeholder={searchWords}
              value={search.query}
              onChange={(event) => onSearch({ ...search, query: event.target.value })}
            />
          </div>
          <Select
            value={search.filter}
            onValueChange={(next) =>
              onSearch({ ...search, category: 'all', filter: TOOLS_FILTERS.find((known) => known === next) ?? 'all' })
            }
          >
            <SelectTrigger size="sm" className="min-w-29.5" aria-label={t('pelago.tools.filter.label', 'Kind of tool')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TOOLS_FILTERS.filter((kind) => isOwn || kind === 'all' || kind === 'tool_server' || kind === 'online').map(
                (kind) => (
                  <SelectItem key={kind} value={kind}>
                    {filterWords[kind]}
                  </SelectItem>
                )
              )}
            </SelectContent>
          </Select>
        </>
      )}
      {search.filter === 'logins' ? (
        <Select
          value={search.category}
          onValueChange={(next) =>
            onSearch({ ...search, category: PELAGO_VAULT_CATEGORIES.find((known) => known === next) ?? 'all' })
          }
        >
          <SelectTrigger size="sm" className="min-w-29.5" aria-label={t('pelago.tools.filter.category', 'Kind of account')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{filterWords.all}</SelectItem>
            {PELAGO_VAULT_CATEGORIES.map((category) => (
              <SelectItem key={category} value={category}>
                {vaultCategoryLabel(category, t)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : null}
      {hostOptions.length > 1 ? (
        <HostCombobox
          value={activeHost.hostId}
          options={hostOptions}
          size="xs"
          className="h-8 w-auto max-w-44 min-w-28"
          ariaLabel={t('pelago.tools.computer', 'Computer')}
          onChange={(next) => {
            const hostId = normalizeExecutionHostId(next)
            if (hostId) {
              setSelectedHostId(hostId)
            }
          }}
        />
      ) : null}
      <div className="ml-auto flex flex-wrap items-center gap-x-5 gap-y-2">
        <Button
          type="button"
          variant="ghost"
          size="icon-toolbar"
          aria-label={checkWords}
          title={checkWords}
          disabled={isChecking}
          onClick={onCheck}
        >
          <RefreshCw
            className={cn('text-muted-foreground', isChecking && 'animate-spin motion-reduce:animate-none')}
            aria-hidden
          />
        </Button>
        {isOwn ? (
          <>
            <Button type="button" variant="link-muted" size="inline" disabled={!isSealed} onClick={onKeyRecord}>
              <History aria-hidden />
              {t('pelago.tools.keyRecord', 'Key record')}
            </Button>
            <Button type="button" variant="link-muted" size="inline" onClick={onPermissions}>
              <ShieldCheck aria-hidden />
              {t('pelago.tools.permissions', 'Permissions granted')}
            </Button>
          </>
        ) : null}
        {isEmpty ? null : (
          <Button type="button" size="sm" data-tools-add="" disabled={isOwn && !isSealed} onClick={onAdd}>
            <Plus aria-hidden />
            {t('pelago.companyTool.add', 'Add a tool')}
          </Button>
        )}
      </div>
    </div>
  )
}
