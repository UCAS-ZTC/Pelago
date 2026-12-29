// Inner form body for PelagoCredentialVaultDialog with presets, connectivity test & payment guard (R2-1).
import { useEffect, useState } from 'react'
import { AlertTriangle, Loader2, Lock } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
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
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import type { Bot } from '../../../../../../shared/bot-types'
import {
  detectForbiddenPaymentCredential,
  PELAGO_VAULT_CATEGORIES,
  type PelagoVaultCategory,
  type PelagoVaultVisibility
} from '../../../../../../shared/ztc-bots/pelago-credential-vault-guard'
import { isOAuth2VaultAuthScheme } from '../../../../../../shared/ztc-bots/pelago-credential-vault-proxy'
import type { PelagoCredentialVaultSummary } from '../../../../../../shared/ztc-bots/pelago-credential-vault-schema'
import type { PelagoDepartmentRecord } from '../../../../../../shared/ztc-bots/pelago-department-schema'
import { upsertPelagoVaultEntry, vaultCategoryLabel } from './pelago-credential-vault-client'
import { formatPelagoVaultError } from './pelago-credential-vault-errors'
import type {
  VaultServicePreset,
  VaultServicePresetId
} from './pelago-credential-vault-presets'
import {
  inferInitialProbeConfig,
  resolveVaultFormValidationError
} from './pelago-credential-vault-probe'
import {
  PelagoCredentialVaultAclPicker,
  PelagoCredentialVaultSecretInputs
} from './PelagoCredentialVaultAclPicker'
import { PelagoCredentialVaultPresetBar } from './PelagoCredentialVaultPresetBar'
import {
  applyPresetToVaultProxyState,
  initialVaultProxyFormState,
  PelagoCredentialVaultProxyFields,
  validateAndBuildVaultProxyPayload,
  type VaultProxyFormState
} from './PelagoCredentialVaultProxyFields'
import {
  PelagoCredentialVaultTestSection,
  type VaultProbeConfig
} from './PelagoCredentialVaultTestSection'
import type { ZtcSharedRuntimeTarget } from './ztc-shared-bot-client'

export function PelagoCredentialVaultForm({
  editing,
  departments,
  bots,
  target,
  saving,
  onSavingChange,
  onDirtyChange,
  onRequestClose,
  onForceClose,
  onSaved
}: {
  editing: PelagoCredentialVaultSummary | null
  departments: readonly PelagoDepartmentRecord[]
  bots: readonly Bot[]
  target?: ZtcSharedRuntimeTarget
  saving: boolean
  onSavingChange: (busy: boolean) => void
  onDirtyChange: (dirty: boolean) => void
  onRequestClose: () => void
  onForceClose: () => void
  onSaved: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const [activePresetId, setActivePresetId] = useState<VaultServicePresetId | null>(null)
  const [category, setCategory] = useState<PelagoVaultCategory>(editing?.category ?? 'dev_service')
  const [label, setLabel] = useState(editing?.label ?? '')
  const [serviceName, setServiceName] = useState(editing?.serviceName ?? '')
  const [loginIdentifier, setLoginIdentifier] = useState(editing?.loginIdentifier ?? '')
  const [url, setUrl] = useState(editing?.url ?? '')
  const [notesNonSecret, setNotesNonSecret] = useState(editing?.notesNonSecret ?? '')
  const [secretValue, setSecretValue] = useState('')
  const [secondarySecret, setSecondarySecret] = useState('')
  const [secretRevision, setSecretRevision] = useState(0)
  const [secondaryRevision, setSecondaryRevision] = useState(0)
  const [recoveryNotes, setRecoveryNotes] = useState('')
  const [clearSecret, setClearSecret] = useState(false)
  const [clearSecondary, setClearSecondary] = useState(false)
  const [clearRecovery, setClearRecovery] = useState(false)
  const [showSecrets, setShowSecrets] = useState(false)
  const [visibility, setVisibility] = useState<PelagoVaultVisibility>(editing?.visibility ?? 'owner_only')
  const [deptIds, setDeptIds] = useState<string[]>(editing?.authorizedDepartmentIds ?? [])
  const [botIds, setBotIds] = useState<string[]>(editing?.authorizedBotIds ?? [])
  const [proxyState, setProxyState] = useState<VaultProxyFormState>(() => initialVaultProxyFormState(editing))
  const [probe, setProbe] = useState<VaultProbeConfig>(() => inferInitialProbeConfig(editing))

  const hasEffectivePrimary = secretValue.trim().length > 0 || (Boolean(editing?.hasSecret) && !clearSecret)
  const hasEffectiveSecondary = secondarySecret.trim().length > 0 || (Boolean(editing?.hasSecondarySecret) && !clearSecondary)
  const proxyCheck = validateAndBuildVaultProxyPayload(proxyState, {
    hasPrimary: hasEffectivePrimary,
    hasSecondary: hasEffectiveSecondary
  })
  const urlInvalid = (() => {
    const trimmed = url.trim()
    if (!trimmed) { return false }
    try {
      const parsed = new URL(trimmed)
      return (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || Boolean(parsed.username || parsed.password)
    } catch { return true }
  })()

  const snapshot = JSON.stringify({
    category, label, serviceName, loginIdentifier, url, notesNonSecret,
    secretValue, secondarySecret, recoveryNotes, clearSecret, clearSecondary,
    clearRecovery, visibility, deptIds, botIds, proxyState
  })
  const [initialSnapshot] = useState(snapshot)
  const isDirty = snapshot !== initialSnapshot
  useEffect(() => { onDirtyChange(isDirty) }, [isDirty, onDirtyChange])

  const missingAclTarget =
    (visibility === 'departments' && deptIds.length === 0) ||
    (visibility === 'bots' && botIds.length === 0)

  const guardCheck = detectForbiddenPaymentCredential({
    label, serviceName, loginIdentifier, url, notesNonSecret,
    secretValue: clearSecret ? '' : secretValue,
    secondarySecret: clearSecondary ? '' : secondarySecret,
    recoveryNotes: clearRecovery ? '' : recoveryNotes
  })

  const toggleId = (list: string[], id: string, setter: (next: string[]) => void) => {
    setter(list.includes(id) ? list.filter((item) => item !== id) : [...list, id])
  }

  const handleSelectPreset = (preset: VaultServicePreset) => {
    setActivePresetId(preset.id)
    setCategory(preset.category)
    setLabel(t(preset.defaultLabelKey, preset.defaultLabelFallback))
    setServiceName(preset.serviceName)
    setLoginIdentifier(preset.loginIdentifierDefault)
    setUrl(preset.url)
    setProxyState((prev) => applyPresetToVaultProxyState(prev, preset))
    setProbe({
      probeUrl: preset.probeUrl,
      probeMethod: preset.probeMethod,
      probeHeaders: preset.probeHeaders,
      probeBody: preset.probeBody
    })
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const validationError = resolveVaultFormValidationError({
      label, serviceName, loginIdentifier, missingAclTarget,
      paymentBlocked: guardCheck.blocked, urlInvalid, proxyState, proxyCheck, t
    })
    if (validationError) { toast.error(validationError); return }
    onSavingChange(true)
    await runWithFinally(
      async () => {
        try {
          await upsertPelagoVaultEntry(
            {
              ...(editing ? { id: editing.id } : {}),
              label: label.trim(), alias: proxyCheck.alias, category,
              serviceName: serviceName.trim(), loginIdentifier: loginIdentifier.trim(),
              url: url.trim() || null, notesNonSecret: notesNonSecret.trim() || null,
              visibility,
              authorizedDepartmentIds: visibility === 'departments' ? deptIds : [],
              authorizedBotIds: visibility === 'bots' ? botIds : [],
              proxy: proxyCheck.proxy,
              ...(clearSecret ? { secretValue: null } : secretValue.length > 0 ? { secretValue } : {}),
              ...(clearSecondary ? { secondarySecret: null } : secondarySecret.length > 0 ? { secondarySecret } : {}),
              ...(clearRecovery ? { recoveryNotes: null } : recoveryNotes.trim().length > 0 ? { recoveryNotes } : {})
            },
            target
          )
          await onSaved()
          toast.success(
            editing
              ? t('pelago.vault.updatedToast', 'Credential entry updated.')
              : t('pelago.vault.createdToast', 'Credential encrypted and saved locally.')
          )
          onForceClose()
        } catch (err) {
          toast.error(formatPelagoVaultError(err, t, t('pelago.vault.saveFailed', 'Could not save entry.')))
        }
      },
      () => onSavingChange(false)
    )
  }

  const isOAuth = proxyState.proxyEnabled && isOAuth2VaultAuthScheme(proxyState.authScheme)
  const submitDisabled =
    saving || guardCheck.blocked || missingAclTarget || urlInvalid || proxyCheck.aliasInvalid ||
    !proxyCheck.proxyValid || !label.trim() || !serviceName.trim() || !loginIdentifier.trim()

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
    >
      <div className="shrink-0 border-b border-border px-6 pt-5 pr-12 pb-3">
        <DialogHeader>
          <DialogTitle>
            <span className="flex items-center gap-1.5">
              <Lock className="size-4 text-primary" aria-hidden />
              <span>
                {editing
                  ? t('pelago.vault.editTitle', 'Edit Account or Key')
                  : t('pelago.vault.addTitle', 'Add Account or Key')}
              </span>
            </span>
          </DialogTitle>
          <DialogDescription>
            {t(
              'pelago.vault.dialogDesc',
              'Encrypted locally via OS keychain/DPAPI. Never exported in snapshots and never disclosed in plaintext to AI models or tools.'
            )}
          </DialogDescription>
        </DialogHeader>
      </div>
      <div className="scrollbar-sleek min-h-0 flex-1 space-y-3 overflow-y-auto px-6 py-4">

      {!editing ? (
        <PelagoCredentialVaultPresetBar activePresetId={activePresetId} onSelectPreset={handleSelectPreset} />
      ) : null}

      {guardCheck.blocked ? (
        <div role="alert" className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-2xs text-destructive">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>{t('pelago.vault.paymentBlocked', 'Bank cards, payment PINs, and crypto seed phrases are not allowed here. Please use a dedicated password manager.')}</span>
        </div>
      ) : null}

      <div className="grid grid-cols-1 items-end gap-2.5 sm:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1">
          <Label htmlFor="vault-category">{t('pelago.vault.categoryLabel', 'Category')}</Label>
          <Select value={category} onValueChange={(v) => setCategory(v as PelagoVaultCategory)}>
            <SelectTrigger id="vault-category" className="w-full" size="sm" density="compact">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PELAGO_VAULT_CATEGORIES.map((cat) => (
                <SelectItem key={cat} value={cat}>{vaultCategoryLabel(cat, t)}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <Label htmlFor="vault-label">{t('pelago.vault.entryLabel', 'Entry Name')}</Label>
          <Input
            id="vault-label"
            autoFocus
            density="compact"
            maxLength={80}
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder={t('pelago.vault.entryLabelPlaceholder', 'e.g. GitHub API / Feishu App')}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 items-end gap-2.5 sm:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1">
          <Label htmlFor="vault-service">{t('pelago.vault.serviceLabel', 'Platform / Service')}</Label>
          <Input
            id="vault-service"
            density="compact"
            maxLength={80}
            value={serviceName}
            onChange={(e) => { setActivePresetId(null); setServiceName(e.target.value) }}
            placeholder={t('pelago.vault.servicePlaceholder', 'e.g. GitHub / Linear / Notion / Feishu')}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <Label
            htmlFor="vault-login"
            title={
              isOAuth
                ? t('pelago.vault.oauthClientIdLabel', 'Client ID / App ID')
                : t('pelago.vault.loginPlaceholder', 'e.g. github-bot or cli_app_id')
            }
          >
            {isOAuth
              ? t('pelago.vault.oauthClientIdLabel', 'Client ID / App ID')
              : t('pelago.vault.loginLabel', 'Account / App ID')}
          </Label>
          <Input
            id="vault-login"
            density="compact"
            maxLength={160}
            value={loginIdentifier}
            onChange={(e) => setLoginIdentifier(e.target.value)}
            placeholder={isOAuth ? 'cli_a1b2c3d4e5' : t('pelago.vault.loginPlaceholder', 'e.g. github-bot or cli_app_id')}
          />
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <Label htmlFor="vault-url">{t('pelago.vault.urlLabel', 'API Base / Service URL (optional)')}</Label>
        <Input
          id="vault-url"
          density="compact"
          maxLength={512}
          aria-invalid={urlInvalid}
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://api.github.com"
        />
        {urlInvalid ? (
          <p className="text-3xs text-destructive">
            {t('pelago.vault.invalidUrlError', 'Service URL must start with http:// or https:// without embedded credentials.')}
          </p>
        ) : null}
      </div>

      <PelagoCredentialVaultSecretInputs
        authScheme={proxyState.proxyEnabled ? proxyState.authScheme : null}
        secretValue={secretValue} secondarySecret={secondarySecret} recoveryNotes={recoveryNotes}
        hasSecret={Boolean(editing?.hasSecret)} hasSecondarySecret={Boolean(editing?.hasSecondarySecret)} hasRecoveryNotes={Boolean(editing?.hasRecoveryNotes)}
        clearSecret={clearSecret} clearSecondary={clearSecondary} clearRecovery={clearRecovery} showSecrets={showSecrets}
        onToggleShow={() => setShowSecrets((v) => !v)}
        onChangeSecret={(v) => { setClearSecret(false); setSecretValue(v); setSecretRevision((n) => n + 1) }}
        onChangeSecondary={(v) => { setClearSecondary(false); setSecondarySecret(v); setSecondaryRevision((n) => n + 1) }}
        onChangeRecovery={(v) => { setClearRecovery(false); setRecoveryNotes(v) }}
        onToggleClearSecret={() => { setClearSecret((v) => !v); setSecretValue(''); setSecretRevision((n) => n + 1) }}
        onToggleClearSecondary={() => { setClearSecondary((v) => !v); setSecondarySecret(''); setSecondaryRevision((n) => n + 1) }}
        onToggleClearRecovery={() => { setClearRecovery((v) => !v); setRecoveryNotes('') }}
      />

      <div className="flex flex-col gap-1">
        <Label htmlFor="vault-notes">{t('pelago.vault.notesLabel', 'General Notes (non-secret)')}</Label>
        <Textarea
          id="vault-notes"
          rows={2}
          maxLength={1000}
          value={notesNonSecret}
          onChange={(e) => setNotesNonSecret(e.target.value)}
          placeholder={t('pelago.vault.notesPlaceholder', 'e.g. Read-only issue tracking token for engineering')}
        />
      </div>

      <PelagoCredentialVaultProxyFields
        state={proxyState}
        hasEffectivePrimary={hasEffectivePrimary}
        hasEffectiveSecondary={hasEffectiveSecondary}
        onChange={(patch) => {
          if (patch.authScheme !== undefined || patch.allowedHostsText !== undefined) {
            setActivePresetId(null)
          }
          if (patch.authScheme !== undefined && patch.authScheme !== proxyState.authScheme) {
            setProbe((prev) => ({ probeUrl: prev.probeUrl, probeMethod: 'GET' }))
          }
          setProxyState((prev) => ({ ...prev, ...patch }))
        }}
        testSection={
          <PelagoCredentialVaultTestSection
            entryId={editing?.id} loginIdentifier={loginIdentifier} secretValue={secretValue} secondarySecret={secondarySecret}
            secretRevision={secretRevision} secondaryRevision={secondaryRevision}
            clearSecret={clearSecret} clearSecondary={clearSecondary}
            proxyPayload={proxyCheck.proxy} proxyReady={proxyState.proxyEnabled && proxyCheck.proxyValid}
            saving={saving} probe={probe} target={target}
            onProbeUrlChange={(nextUrl) => {
              const isGqlUrl =
                proxyState.allowReadOnlyGraphql &&
                /(?:^|\/)(?:graphql|gql)(?:\/v\d+)?\/?(?:[?#]|$)/i.test(nextUrl.trim())
              setProbe((prev) =>
                isGqlUrl
                  ? {
                      ...prev,
                      probeUrl: nextUrl,
                      probeMethod: 'POST',
                      probeHeaders: { 'content-type': 'application/json', ...prev.probeHeaders },
                      probeBody: prev.probeBody?.trim() || '{"query":"{ __typename }"}'
                    }
                  : { probeUrl: nextUrl, probeMethod: 'GET' }
              )
            }}
          />
        }
      />

      <PelagoCredentialVaultAclPicker
        visibility={visibility} departments={departments} bots={bots}
        deptIds={deptIds} botIds={botIds} onVisibilityChange={setVisibility}
        onToggleDept={(id) => toggleId(deptIds, id, setDeptIds)}
        onToggleBot={(id) => toggleId(botIds, id, setBotIds)}
      />

      </div>
      <div className="shrink-0 border-t border-border bg-card/95 px-6 py-3">
        <DialogFooter>
          <Button type="button" variant="ghost" disabled={saving} onClick={onRequestClose}>
            {t('ztc.cards.cancel', 'Cancel')}
          </Button>
          <Button type="submit" disabled={submitDisabled}>
            {saving ? <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden /> : null}
            <span>{editing ? t('ztc.org.saveBtn', 'Save') : t('pelago.vault.saveNewBtn', 'Save Encrypted')}</span>
          </Button>
        </DialogFooter>
      </div>
    </form>
  )
}
