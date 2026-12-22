import { useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import {
  BOT_TOOL_ENV_NAME_PATTERN,
  BOT_TOOL_HEADER_NAME_PATTERN
} from '../../../../shared/bot-tools'
import { createNonSecureContextUuid as createBrowserUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import {
  formatVaultRef,
  hasVaultRefToken
} from '../../../../shared/ztc-bots/pelago-credential-vault-proxy'
import type { PelagoCredentialVaultSummary } from '../../../../shared/ztc-bots/pelago-credential-vault-schema'
import { Eye, EyeOff, KeyRound, Loader2, Lock } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/class-names'
import { listPelagoVaultEntries } from '@/components/settings/bots/ztc-shared/pelago-credential-vault-client'
import { defaultVaultEntryRefSlot } from '@/components/settings/bots/ztc-shared/PelagoCredentialVaultProxyFields'
import type { SecretDraft } from '../../../../shared/bots/bot-tool-draft'

// A saved value in a dense row: hidden, but plainly there.
const SAVED_DOTS = '\u2022'.repeat(16)

export function BotToolSecretRows({
  rows,
  kind,
  onChange,
  locked = false,
  dense = false,
  allowVaultPicker = false
}: {
  rows: SecretDraft[]
  kind: 'header' | 'variable'
  onChange: (rows: SecretDraft[]) => void
  /** Settings' form: a lock on saved values, and no note unless saved rows are present. */
  locked?: boolean
  /** 28 px fields, as a settings card's launch fields. */
  dense?: boolean
  /** Only enabled for local desktop Host MCP servers (Settings -> MCP Servers). */
  allowVaultPicker?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const [revealed, setRevealed] = useState<ReadonlySet<string>>(new Set())
  const [vaultEntries, setVaultEntries] = useState<readonly PelagoCredentialVaultSummary[] | null>(
    null
  )
  const [vaultLoading, setVaultLoading] = useState(false)
  const [openPickerRowId, setOpenPickerRowId] = useState<string | null>(null)
  const loadSeqRef = useRef(0)
  const update = (index: number, changes: Partial<SecretDraft>) =>
    onChange(rows.map((row, i) => (i === index ? { ...row, ...changes } : row)))
  const loadVaultChoices = async () => {
    const seq = ++loadSeqRef.current
    setVaultLoading(true)
    try {
      const res = await listPelagoVaultEntries()
      if (seq === loadSeqRef.current) {
        setVaultEntries(res.available ? res.entries.filter((e) => e.proxy?.enabled) : [])
      }
    } catch {
      if (seq === loadSeqRef.current) {
        setVaultEntries([])
      }
    } finally {
      if (seq === loadSeqRef.current) {
        setVaultLoading(false)
      }
    }
  }
  const insertVaultRef = (index: number, row: SecretDraft, entry: PelagoCredentialVaultSummary) => {
    const token = formatVaultRef(entry.alias ?? entry.id, defaultVaultEntryRefSlot(entry))
    const isAuthHeader =
      kind === 'header' && row.key.trim().toLowerCase() === 'authorization'
    update(index, { value: isAuthHeader ? `Bearer ${token}` : token })
    setOpenPickerRowId(null)
  }
  const toggleReveal = (id: string) =>
    setRevealed((current) => {
      const next = new Set(current)
      if (next.has(id)) {
        next.delete(id)
      } else {
        next.add(id)
      }
      return next
    })
  const hasConfigured = rows.some((row) => row.configured)
  const showHint = !locked || hasConfigured

  return (
    <div className="space-y-2">
      {rows.map((row, index) => {
        const isVaultRef = hasVaultRefToken(row.value)
        const isRevealed = revealed.has(row.id) || isVaultRef
        const showLock = locked && row.configured && row.value === ''
        return (
          <div
            key={row.id}
            className="grid grid-cols-1 items-center gap-2 sm:grid-cols-[1fr_1fr_auto]"
          >
            <Input
              variant="code"
              className={cn('min-w-0 flex-1', dense && 'h-7')}
              aria-label={
                kind === 'header'
                  ? t('settings.bots.tools.details.headerName', 'header name {{index}}', {
                      index: index + 1
                    })
                  : t('settings.bots.tools.details.variableName', 'variable name {{index}}', {
                      index: index + 1
                    })
              }
              value={row.key}
              maxLength={256}
              aria-invalid={
                row.key !== '' &&
                !(
                  kind === 'header' ? BOT_TOOL_HEADER_NAME_PATTERN : BOT_TOOL_ENV_NAME_PATTERN
                ).test(row.key)
              }
              onChange={(event) => update(index, { key: event.target.value, configured: false })}
              placeholder={t('settings.bots.tools.details.keyPlaceholder', 'Name')}
            />
            <div className="flex min-w-0 flex-1 items-center gap-1">
              <Input
                variant="code"
                data-secret-value=""
                className={cn('min-w-0 flex-1', dense && 'h-7')}
                type={isRevealed ? 'text' : 'password'}
                autoComplete="new-password"
                aria-label={
                  kind === 'header'
                    ? t('settings.bots.tools.details.headerValue', 'header value {{index}}', {
                        index: index + 1
                      })
                    : t('settings.bots.tools.details.variableValue', 'variable value {{index}}', {
                        index: index + 1
                      })
                }
                value={row.value}
                maxLength={4096}
                aria-invalid={row.key !== '' && !row.configured && row.value === ''}
                onChange={(event) => update(index, { value: event.target.value })}
                placeholder={
                  row.configured && dense
                    ? SAVED_DOTS
                    : row.configured
                      ? t(
                          'settings.bots.tools.details.savedPlaceholder',
                          'Saved value · enter to replace'
                        )
                      : t('settings.bots.tools.details.valuePlaceholder', 'Value')
                }
              />
              {showLock ? (
                <Lock
                  aria-hidden
                  className="pointer-events-none size-3.5 shrink-0 text-muted-foreground"
                />
              ) : null}
              {allowVaultPicker ? (
                <Popover
                  open={openPickerRowId === row.id}
                  onOpenChange={(open) => {
                    setOpenPickerRowId(open ? row.id : null)
                    if (open) {
                      void loadVaultChoices()
                    }
                  }}
                >
                  <PopoverTrigger asChild>
                    <Button
                      type="button"
                      variant="muted-field-icon"
                      size="icon-xs"
                      aria-label={t(
                        'pelago.vault.insertVaultRefAria',
                        'Insert Credential Archive reference'
                      )}
                      title={t(
                        'pelago.vault.insertVaultRefTitle',
                        'Insert ${vault:<alias>} reference from Credential Archive'
                      )}
                    >
                      <KeyRound className="size-3.5" aria-hidden />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent align="end" tone="panel">
                    <div className="w-64 space-y-1.5 p-2.5">
                      <p className="text-2xs font-semibold text-foreground">
                        {t('pelago.vault.pickerTitle', 'Insert Vault Reference')}
                      </p>
                      <p className="text-3xs text-muted-foreground">
                        {t(
                          'pelago.vault.pickerDesc',
                          'Injects the real secret locally at runtime only for authorized employees.'
                        )}
                      </p>
                      {vaultLoading ? (
                        <div className="flex items-center gap-1.5 py-2 text-3xs text-muted-foreground">
                          <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
                          <span>{t('pelago.vault.loading', 'Unlocking local vault…')}</span>
                        </div>
                      ) : !vaultEntries || vaultEntries.length === 0 ? (
                        <p className="py-1.5 text-3xs text-muted-foreground">
                          {t(
                            'pelago.vault.pickerEmpty',
                            'No proxy-enabled vault credentials yet. Enable Controlled Execution Proxy in Company -> Credential Archive.'
                          )}
                        </p>
                      ) : (
                        <div className="scrollbar-sleek max-h-44 space-y-1 overflow-y-auto pt-1">
                          {vaultEntries.map((entry) => {
                            const ref = formatVaultRef(
                              entry.alias ?? entry.id,
                              defaultVaultEntryRefSlot(entry)
                            )
                            return (
                              <button
                                key={entry.id}
                                type="button"
                                onClick={() => insertVaultRef(index, row, entry)}
                                className="flex w-full flex-col items-start gap-0.5 rounded-md border border-transparent px-2 py-1.5 text-left transition-colors hover:border-border hover:bg-muted/60"
                              >
                                <span className="w-full truncate text-2xs font-medium text-foreground">
                                  {entry.label}
                                </span>
                                <span className="w-full truncate font-mono text-3xs text-muted-foreground">
                                  {ref} · {entry.serviceName}
                                </span>
                              </button>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  </PopoverContent>
                </Popover>
              ) : null}
              {!isVaultRef ? (
                <Button
                  type="button"
                  variant="muted-field-icon"
                  size="icon-xs"
                  aria-label={
                    isRevealed
                      ? t('settings.bots.tools.details.hideValue', 'Hide value')
                      : t('settings.bots.tools.details.showValue', 'Show value')
                  }
                  aria-pressed={isRevealed}
                  onClick={() => toggleReveal(row.id)}
                >
                  {isRevealed ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                </Button>
              ) : null}
            </div>
            <Button
              type="button"
              variant="ghost"
              className="justify-self-end"
              size={dense ? 'xs' : 'sm'}
              aria-label={
                kind === 'header'
                  ? t('settings.bots.tools.details.removeHeader', 'Remove header {{index}}', {
                      index: index + 1
                    })
                  : t('settings.bots.tools.details.removeVariable', 'Remove variable {{index}}', {
                      index: index + 1
                    })
              }
              onClick={() => {
                setRevealed((current) => {
                  if (!current.has(row.id)) {
                    return current
                  }
                  const next = new Set(current)
                  next.delete(row.id)
                  return next
                })
                onChange(rows.filter((_, i) => i !== index))
              }}
            >
              {t('settings.bots.tools.details.remove', 'Remove')}
            </Button>
          </div>
        )
      })}
      <Button
        type="button"
        variant="link"
        size="inlineText"
        onClick={() =>
          onChange([...rows, { id: createBrowserUuid(), key: '', value: '', configured: false }])
        }
      >
        {kind === 'header'
          ? t('settings.bots.tools.details.addHeader', '+ Add header')
          : t('settings.bots.tools.details.addVariable', '+ Add variable')}
      </Button>
      {showHint || allowVaultPicker ? (
        <p className="text-xs text-muted-foreground">
          {showHint
            ? t(
                'settings.bots.tools.details.secretsHint',
                'Saved values stay private. Leave a saved value blank to keep it, enter a value to replace it, or remove its row to delete it.'
              )
            : null}
          {showHint && allowVaultPicker ? ' ' : null}
          {allowVaultPicker
            ? t(
                'pelago.vault.mcpRefHint',
                'Supports {{ref}} placeholders resolved locally per authorized employee.',
                { ref: '${vault:<alias>}' }
              )
            : null}
        </p>
      ) : null}
    </div>
  )
}
