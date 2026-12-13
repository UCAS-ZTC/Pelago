// ACL visibility selector and encrypted secret input group for Pelago Credential Vault entries.
import { Eye, EyeOff } from 'lucide-react'
import { Button } from '@/components/ui/button'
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

export function PelagoCredentialVaultSecretInputs({
  secretValue,
  secondarySecret,
  recoveryNotes,
  hasSecret,
  hasSecondarySecret,
  hasRecoveryNotes,
  clearSecret,
  clearSecondary,
  clearRecovery,
  showSecrets,
  onToggleShow,
  onChangeSecret,
  onChangeSecondary,
  onChangeRecovery,
  onToggleClearSecret,
  onToggleClearSecondary,
  onToggleClearRecovery
}: {
  secretValue: string
  secondarySecret: string
  recoveryNotes: string
  hasSecret: boolean
  hasSecondarySecret: boolean
  hasRecoveryNotes: boolean
  clearSecret: boolean
  clearSecondary: boolean
  clearRecovery: boolean
  showSecrets: boolean
  onToggleShow: () => void
  onChangeSecret: (v: string) => void
  onChangeSecondary: (v: string) => void
  onChangeRecovery: (v: string) => void
  onToggleClearSecret: () => void
  onToggleClearSecondary: () => void
  onToggleClearRecovery: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border/80 bg-muted/20 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-2xs font-medium text-foreground">
          {t('pelago.vault.sealedSection', 'Encrypted Secrets (Owner-Only, Never Sent to AI)')}
        </span>
        <Button type="button" size="xs" variant="ghost" onClick={onToggleShow}>
          {showSecrets ? <EyeOff className="size-3" /> : <Eye className="size-3" />}
          <span>
            {showSecrets ? t('pelago.vault.hide', 'Hide') : t('pelago.vault.show', 'Show')}
          </span>
        </Button>
      </div>
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor="vault-secret">
            {t('pelago.vault.passwordLabel', 'Password / App Password')}
          </Label>
          {hasSecret ? (
            <button
              type="button"
              onClick={onToggleClearSecret}
              className={cn(
                'text-3xs underline-offset-2 hover:underline',
                clearSecret ? 'font-medium text-destructive' : 'text-muted-foreground'
              )}
            >
              {clearSecret
                ? t('pelago.vault.willClearSecret', 'Will clear on save (undo)')
                : t('pelago.vault.clearSavedSecret', 'Clear saved value')}
            </button>
          ) : null}
        </div>
        <Input
          id="vault-secret"
          type={showSecrets ? 'text' : 'password'}
          autoComplete="new-password"
          density="compact"
          disabled={clearSecret}
          value={secretValue}
          onChange={(e) => onChangeSecret(e.target.value)}
          placeholder={
            clearSecret
              ? t('pelago.vault.willClearPlaceholder', 'Saved value will be cleared on save')
              : hasSecret
                ? t('pelago.vault.keepExisting', 'Leave blank to keep existing encrypted value')
                : t('pelago.vault.passwordPlaceholder', 'Enter password or app-specific password')
          }
        />
      </div>
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor="vault-secondary">
            {t('pelago.vault.secondaryLabel', 'Token / Cookie / API Key (optional)')}
          </Label>
          {hasSecondarySecret ? (
            <button
              type="button"
              onClick={onToggleClearSecondary}
              className={cn(
                'text-3xs underline-offset-2 hover:underline',
                clearSecondary ? 'font-medium text-destructive' : 'text-muted-foreground'
              )}
            >
              {clearSecondary
                ? t('pelago.vault.willClearSecret', 'Will clear on save (undo)')
                : t('pelago.vault.clearSavedSecret', 'Clear saved value')}
            </button>
          ) : null}
        </div>
        <Input
          id="vault-secondary"
          type={showSecrets ? 'text' : 'password'}
          autoComplete="new-password"
          density="compact"
          disabled={clearSecondary}
          value={secondarySecret}
          onChange={(e) => onChangeSecondary(e.target.value)}
          placeholder={
            clearSecondary
              ? t('pelago.vault.willClearPlaceholder', 'Saved value will be cleared on save')
              : hasSecondarySecret
                ? t('pelago.vault.keepExisting', 'Leave blank to keep existing encrypted value')
                : t('pelago.vault.secondaryPlaceholder', 'Optional session token or access key')
          }
        />
      </div>
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor="vault-recovery">
            {t('pelago.vault.recoveryLabel', '2FA / Recovery Note (optional, non-financial)')}
          </Label>
          {hasRecoveryNotes ? (
            <button
              type="button"
              onClick={onToggleClearRecovery}
              className={cn(
                'text-3xs underline-offset-2 hover:underline',
                clearRecovery ? 'font-medium text-destructive' : 'text-muted-foreground'
              )}
            >
              {clearRecovery
                ? t('pelago.vault.willClearSecret', 'Will clear on save (undo)')
                : t('pelago.vault.clearSavedSecret', 'Clear saved value')}
            </button>
          ) : null}
        </div>
        <Input
          id="vault-recovery"
          type={showSecrets ? 'text' : 'password'}
          autoComplete="off"
          density="compact"
          disabled={clearRecovery}
          value={recoveryNotes}
          onChange={(e) => onChangeRecovery(e.target.value)}
          placeholder={
            clearRecovery
              ? t('pelago.vault.willClearPlaceholder', 'Saved value will be cleared on save')
              : hasRecoveryNotes
                ? t('pelago.vault.keepExisting', 'Leave blank to keep existing encrypted value')
                : t('pelago.vault.recoveryPlaceholder', 'e.g. Authenticator app on iPhone')
          }
        />
      </div>
    </div>
  )
}

export function PelagoCredentialVaultAclPicker({
  visibility,
  departments,
  bots,
  deptIds,
  botIds,
  onVisibilityChange,
  onToggleDept,
  onToggleBot
}: {
  visibility: PelagoVaultVisibility
  departments: readonly PelagoDepartmentRecord[]
  bots: readonly Bot[]
  deptIds: readonly string[]
  botIds: readonly string[]
  onVisibilityChange: (next: PelagoVaultVisibility) => void
  onToggleDept: (deptId: string) => void
  onToggleBot: (botId: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border/80 bg-muted/15 p-3">
      <div className="flex flex-col gap-1">
        <Label htmlFor="vault-visibility">
          {t('pelago.vault.visibilityLabel', 'AI Employee Index Visibility (Metadata Only)')}
        </Label>
        <Select
          value={visibility}
          onValueChange={(v) => onVisibilityChange(v as PelagoVaultVisibility)}
        >
          <SelectTrigger id="vault-visibility" className="w-full" size="sm" density="compact">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="owner_only">
              {t('pelago.vault.visOwnerOnly', 'Founder Private Only (Hidden from all AI)')}
            </SelectItem>
            <SelectItem value="departments">
              {t('pelago.vault.visDepartments', 'Specific Departments (Name & Account ID only)')}
            </SelectItem>
            <SelectItem value="bots">
              {t('pelago.vault.visBots', 'Specific Employees (Name & Account ID only)')}
            </SelectItem>
          </SelectContent>
        </Select>
      </div>

      {visibility === 'departments' ? (
        <div className="flex flex-wrap gap-1.5">
          {departments.length === 0 ? (
            <span className="text-2xs text-muted-foreground">
              {t('pelago.vault.noDepts', 'No departments created yet.')}
            </span>
          ) : (
            departments.map((dept) => {
              const picked = deptIds.includes(dept.deptId)
              return (
                <button
                  key={dept.deptId}
                  type="button"
                  aria-pressed={picked}
                  onClick={() => onToggleDept(dept.deptId)}
                  className={cn(
                    'rounded-md border px-2 py-1 text-2xs transition-colors',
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
        <div className="flex flex-wrap gap-1.5">
          {bots.length === 0 ? (
            <span className="text-2xs text-muted-foreground">
              {t('pelago.vault.noBots', 'No employees created yet.')}
            </span>
          ) : (
            bots.map((bot) => {
              const picked = botIds.includes(bot.id)
              return (
                <button
                  key={bot.id}
                  type="button"
                  aria-pressed={picked}
                  onClick={() => onToggleBot(bot.id)}
                  className={cn(
                    'rounded-md border px-2 py-1 text-2xs transition-colors',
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
