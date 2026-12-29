// The form of the vault dialog: a service with one key on top, everything else folded under "More settings".
import { useEffect, useState } from 'react'
import { AlertTriangle, ChevronDown, ChevronRight, Loader2, Lock } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import type { Bot } from '../../../../../../shared/bot-types'
import {
  detectForbiddenPaymentCredential,
  type PelagoVaultVisibility
} from '../../../../../../shared/ztc-bots/pelago-credential-vault-guard'
import {
  isOAuth2VaultAuthScheme,
  matchesVaultAllowedHost
} from '../../../../../../shared/ztc-bots/pelago-credential-vault-proxy'
import type { PelagoCredentialVaultSummary } from '../../../../../../shared/ztc-bots/pelago-credential-vault-schema'
import type { PelagoDepartmentRecord } from '../../../../../../shared/ztc-bots/pelago-department-schema'
import { upsertPelagoVaultEntry } from './pelago-credential-vault-client'
import { formatPelagoVaultError } from './pelago-credential-vault-errors'
import {
  findVaultServicePreset,
  type VaultServicePreset,
  type VaultServicePresetId
} from './pelago-credential-vault-presets'
import {
  inferInitialProbeConfig,
  probeForUrl,
  resolveVaultFormValidationError
} from './pelago-credential-vault-probe'
import {
  applyPresetToVaultServiceState,
  buildVaultServicePayload,
  followServiceAddress,
  initialVaultServiceState,
  isSimpleVaultScheme,
  readServiceAddress,
  sampleForMethod,
  type VaultServiceState
} from './pelago-credential-vault-service-state'
import { PelagoCredentialVaultAclPicker } from './PelagoCredentialVaultAclPicker'
import { PelagoCredentialVaultHowToUse } from './PelagoCredentialVaultHowToUse'
import {
  PelagoCredentialVaultMoreSettings,
  type VaultEntryDetails
} from './PelagoCredentialVaultMoreSettings'
import { PelagoCredentialVaultNoAskFields } from './PelagoCredentialVaultNoAskFields'
import { PelagoCredentialVaultPresetBar } from './PelagoCredentialVaultPresetBar'
import {
  applyPresetToVaultProxyState,
  initialVaultProxyFormState,
  PelagoCredentialVaultProxyFields,
  validateAndBuildVaultProxyPayload,
  type VaultProxyFormState
} from './PelagoCredentialVaultProxyFields'
import { PelagoCredentialVaultSearchOffer } from './PelagoCredentialVaultSearchOffer'
import {
  PelagoCredentialVaultKeyInput,
  PelagoCredentialVaultOtherSecrets
} from './PelagoCredentialVaultSecretInputs'
import {
  PelagoCredentialVaultAddressFields,
  PelagoCredentialVaultKeyWayFields
} from './PelagoCredentialVaultServiceFields'
import {
  PelagoCredentialVaultTestSection,
  type VaultProbeConfig
} from './PelagoCredentialVaultTestSection'
import { PelagoCredentialVaultTryOnce } from './PelagoCredentialVaultTryOnce'
import type { ZtcSharedRuntimeTarget } from './ztc-shared-bot-client'

type SecretDraft = { value: string; isCleared: boolean; revision: number }
const NO_SECRET: SecretDraft = { value: '', isCleared: false, revision: 0 }

/** What the host does with a secret: nothing said keeps it, null clears it. */
const secretPatch = (draft: SecretDraft): string | null | undefined =>
  draft.isCleared ? null : draft.value.trim().length > 0 ? draft.value : undefined

function initialService(editing: PelagoCredentialVaultSummary | null, probe: VaultProbeConfig): VaultServiceState {
  const service = initialVaultServiceState(editing)
  const isProbed = probe.probeUrl === service.address && probe.probeMethod === service.method
  return isProbed
    ? { ...service, sample: probe.probeBody ?? service.sample, sampleHeaders: probe.probeHeaders }
    : service
}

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
  const [label, setLabel] = useState(editing?.label ?? '')
  const [details, setDetails] = useState<VaultEntryDetails>({
    category: editing?.category ?? 'dev_service',
    serviceName: editing?.serviceName ?? '',
    loginIdentifier: editing?.loginIdentifier ?? '',
    url: editing?.url ?? '',
    notesNonSecret: editing?.notesNonSecret ?? ''
  })
  const [secret, setSecret] = useState(NO_SECRET)
  const [secondary, setSecondary] = useState(NO_SECRET)
  const [recovery, setRecovery] = useState(NO_SECRET)
  const [showSecrets, setShowSecrets] = useState(false)
  const [visibility, setVisibility] = useState<PelagoVaultVisibility>(editing?.visibility ?? 'owner_only')
  const [deptIds, setDeptIds] = useState<string[]>(editing?.authorizedDepartmentIds ?? [])
  const [botIds, setBotIds] = useState<string[]>(editing?.authorizedBotIds ?? [])
  const [proxyState, setProxyState] = useState<VaultProxyFormState>(() => initialVaultProxyFormState(editing))
  const [probe, setProbe] = useState<VaultProbeConfig>(() => inferInitialProbeConfig(editing))
  const [service, setService] = useState<VaultServiceState>(() => initialService(editing, probe))
  // What a saved entry needs from below is in view at once.
  const [isMoreOpen, setIsMoreOpen] = useState(
    () => editing !== null && !(editing.proxy?.enabled && isSimpleVaultScheme(editing.proxy.authScheme))
  )

  const isSimple = isSimpleVaultScheme(proxyState.authScheme)
  const proxyCheck = validateAndBuildVaultProxyPayload(proxyState, {
    hasPrimary: secret.value.trim().length > 0 || (Boolean(editing?.hasSecret) && !secret.isCleared),
    hasSecondary: secondary.value.trim().length > 0 || (Boolean(editing?.hasSecondarySecret) && !secondary.isCleared)
  })
  const { standingCalls, ...mainCallPatch } = buildVaultServicePayload(service, proxyState.allowPrivateNetwork)
  const proxyPayload = proxyCheck.proxy ? { ...proxyCheck.proxy, ...mainCallPatch } : null
  const isReachable = (address: string): boolean =>
    matchesVaultAllowedHost(new URL(address), proxyCheck.parsedHosts.valid, proxyState.allowPrivateNetwork)
  const serviceAddress = readServiceAddress(service.address, proxyState.allowPrivateNetwork)
  const isOutsideHosts = serviceAddress !== null && !isReachable(serviceAddress.address)
  const addressInvalid =
    proxyState.proxyEnabled && service.isAddressTouched && Boolean(service.address.trim()) &&
    (serviceAddress === null || serviceAddress.problem !== null || isOutsideHosts)
  const urlInvalid = Boolean(details.url.trim()) && readServiceAddress(details.url, true) === null
  const howToUseHoldsKey = [secret.value, secondary.value].some(
    (value) => value.trim().length >= 4 && service.howToUse.includes(value.trim())
  )

  const snapshot = JSON.stringify({
    label, details, secret, secondary, recovery, visibility, deptIds, botIds, proxyState,
    service: { ...service, sample: '' }
  })
  const [initialSnapshot] = useState(snapshot)
  const isDirty = snapshot !== initialSnapshot
  useEffect(() => { onDirtyChange(isDirty) }, [isDirty, onDirtyChange])

  const missingAclTarget =
    (visibility === 'departments' && deptIds.length === 0) || (visibility === 'bots' && botIds.length === 0)
  const guardCheck = detectForbiddenPaymentCredential({
    ...details, label, howToUse: service.howToUse,
    secretValue: secret.value, secondarySecret: secondary.value, recoveryNotes: recovery.value
  })

  const toggleId = (list: string[], id: string, setter: (next: string[]) => void) => {
    setter(list.includes(id) ? list.filter((item) => item !== id) : [...list, id])
  }
  const secretField = (
    draft: SecretDraft, setDraft: (next: SecretDraft) => void, isSaved: boolean | undefined
  ) => ({
    value: draft.value,
    isSaved: Boolean(isSaved),
    isCleared: draft.isCleared,
    isShown: showSecrets,
    onChange: (value: string) => setDraft({ value, isCleared: false, revision: draft.revision + 1 }),
    onToggleClear: () => setDraft({ value: '', isCleared: !draft.isCleared, revision: draft.revision + 1 })
  })

  const handleSelectPreset = (preset: VaultServicePreset) => {
    setActivePresetId(preset.id)
    setLabel(t(preset.defaultLabelKey, preset.defaultLabelFallback))
    setDetails((prev) => ({
      ...prev, category: preset.category, serviceName: preset.serviceName,
      loginIdentifier: preset.loginIdentifierDefault, url: preset.url
    }))
    setProxyState((prev) => applyPresetToVaultProxyState(prev, preset))
    setService(
      applyPresetToVaultServiceState(
        preset,
        preset.howToUseKey ? t(preset.howToUseKey, preset.howToUseFallback ?? '') : ''
      )
    )
    setProbe({
      probeUrl: preset.probeUrl, probeMethod: preset.probeMethod,
      probeHeaders: preset.probeHeaders, probeBody: preset.probeBody
    })
    setIsMoreOpen(!isSimpleVaultScheme(preset.authScheme))
  }

  const handleAddressChange = (address: string) => {
    const followed = followServiceAddress({ before: service.address, next: address, url: details.url, proxy: proxyState })
    setService((prev) => ({ ...prev, address, isAddressTouched: true }))
    setDetails((prev) => ({ ...prev, url: followed.url }))
    setProxyState((prev) => ({ ...prev, ...followed.proxy }))
  }

  const handleProxyChange = (patch: Partial<VaultProxyFormState>) => {
    if (patch.authScheme !== undefined && patch.authScheme !== proxyState.authScheme) {
      setProbe((prev) => ({ probeUrl: prev.probeUrl, probeMethod: 'GET' }))
    }
    const next = { ...proxyState, ...patch }
    // An address in the owner's own network counts only once such addresses are allowed.
    const isNetworkAllowed = patch.allowPrivateNetwork === true && Boolean(service.address.trim())
    setProxyState(
      isNetworkAllowed
        ? { ...next, ...followServiceAddress({ before: '', next: service.address, url: details.url, proxy: next }).proxy }
        : next
    )
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const validationError = resolveVaultFormValidationError({
      label, loginIdentifier: details.loginIdentifier, missingAclTarget, paymentBlocked: guardCheck.blocked,
      urlInvalid, addressInvalid, howToUseHoldsKey, proxyState, proxyCheck, t
    })
    if (validationError) {
      toast.error(validationError)
      setIsMoreOpen((open) => open || urlInvalid || proxyCheck.aliasInvalid || proxyCheck.hasInvalidHosts || !isSimple)
      return
    }
    onSavingChange(true)
    await runWithFinally(
      async () => {
        try {
          await upsertPelagoVaultEntry(
            {
              ...(editing ? { id: editing.id } : {}),
              label: label.trim(), alias: proxyCheck.alias, category: details.category,
              serviceName: details.serviceName.trim() || label.trim(),
              loginIdentifier: details.loginIdentifier.trim(),
              url: details.url.trim() || null, notesNonSecret: details.notesNonSecret.trim() || null,
              howToUse: service.howToUse.trim() || null,
              visibility,
              authorizedDepartmentIds: visibility === 'departments' ? deptIds : [],
              authorizedBotIds: visibility === 'bots' ? botIds : [],
              proxy: proxyPayload,
              standingCalls: proxyPayload ? standingCalls.filter((call) => isReachable(call.address)) : [],
              secretValue: secretPatch(secret), secondarySecret: secretPatch(secondary),
              recoveryNotes: secretPatch(recovery)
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

  const authScheme = proxyState.proxyEnabled ? proxyState.authScheme : null
  const activePreset = findVaultServicePreset(activePresetId)
  const secretFields = { secretValue: secretPatch(secret), secondarySecret: secretPatch(secondary) }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="flex min-h-0 flex-1 flex-col overflow-hidden">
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
            {t('pelago.vault.dialogShortDesc', 'Set up a service once, and every employee you allow can use it without seeing the key.')}
          </DialogDescription>
        </DialogHeader>
      </div>
      <div className="scrollbar-sleek min-h-0 flex-1 space-y-3 overflow-x-hidden overflow-y-auto px-6 py-4">
        {!editing ? (
          <PelagoCredentialVaultPresetBar activePresetId={activePresetId} onSelectPreset={handleSelectPreset} />
        ) : null}
        {guardCheck.blocked ? (
          <div role="alert" className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-2xs text-destructive">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span>{t('pelago.vault.paymentBlocked', 'Bank cards, payment PINs, and crypto seed phrases are not allowed here. Please use a dedicated password manager.')}</span>
          </div>
        ) : null}

        <div className="flex min-w-0 flex-col gap-1">
          <Label htmlFor="vault-label">{t('pelago.vault.entryLabel', 'Entry Name')}</Label>
          <Input
            id="vault-label" autoFocus density="compact" maxLength={80} value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder={t('pelago.vault.entryLabelPlaceholder', 'e.g. GitHub API / Feishu App')}
          />
        </div>
        <PelagoCredentialVaultAddressFields
          service={service} proxy={proxyState} isOutsideHosts={isOutsideHosts}
          onAddressChange={handleAddressChange}
          onMethodChange={(method) =>
            setService((prev) => ({
              ...prev, method, isAddressTouched: true, sample: sampleForMethod(prev.sample, method)
            }))
          }
        />
        <PelagoCredentialVaultKeyInput
          authScheme={authScheme}
          {...secretField(secret, setSecret, editing?.hasSecret)}
          onToggleShown={() => setShowSecrets((shown) => !shown)}
        />
        {activePreset?.webSearchProvider ? (
          <PelagoCredentialVaultSearchOffer
            provider={activePreset.webSearchProvider} serviceName={activePreset.serviceName}
            apiKey={secret.value} onDone={onForceClose}
          />
        ) : null}
        <PelagoCredentialVaultKeyWayFields
          proxy={proxyState} onChange={handleProxyChange}
          isNameMissing={proxyCheck.missingProxyHeader} isNameInvalid={proxyCheck.invalidProxyHeader}
        />
        <PelagoCredentialVaultAclPicker
          visibility={visibility} departments={departments} bots={bots}
          deptIds={deptIds} botIds={botIds} onVisibilityChange={setVisibility}
          onToggleDept={(id) => toggleId(deptIds, id, setDeptIds)}
          onToggleBot={(id) => toggleId(botIds, id, setBotIds)}
        />
        <PelagoCredentialVaultHowToUse
          value={service.howToUse} holdsKey={howToUseHoldsKey}
          onChange={(howToUse) => setService((prev) => ({ ...prev, howToUse }))}
        />
        {proxyState.proxyEnabled && serviceAddress ? (
          <PelagoCredentialVaultNoAskFields
            service={service} allowsOtherWrites={proxyState.allowWriteMethods} isReachable={isReachable}
            onChange={(patch) => setService((prev) => ({ ...prev, ...patch }))}
          />
        ) : null}
        {isSimple && proxyState.proxyEnabled && (service.method === 'GET' || service.method === 'POST') ? (
          <PelagoCredentialVaultTryOnce
            service={service} proxyPayload={proxyPayload} entryId={editing?.id} target={target}
            isReady={!saving && proxyCheck.proxyValid && serviceAddress?.problem === null && !isOutsideHosts}
            secretFields={secretFields} keyRevision={secret.revision + secondary.revision}
            onSampleChange={(sample) => setService((prev) => ({ ...prev, sample }))}
          />
        ) : null}

        <Button type="button" size="xs" variant="ghost" aria-expanded={isMoreOpen} onClick={() => setIsMoreOpen((open) => !open)}>
          {isMoreOpen ? <ChevronDown className="size-3" aria-hidden /> : <ChevronRight className="size-3" aria-hidden />}
          {t('pelago.vault.moreSettings', 'More settings')}
        </Button>
        {isMoreOpen ? (
          <>
            <PelagoCredentialVaultMoreSettings
              details={details} urlInvalid={urlInvalid}
              isOAuth={authScheme !== null && isOAuth2VaultAuthScheme(authScheme)}
              onChange={(patch) => setDetails((prev) => ({ ...prev, ...patch }))}
              otherSecrets={
                <PelagoCredentialVaultOtherSecrets
                  authScheme={authScheme}
                  secondary={secretField(secondary, setSecondary, editing?.hasSecondarySecret)}
                  recovery={secretField(recovery, setRecovery, editing?.hasRecoveryNotes)}
                />
              }
            />
            <PelagoCredentialVaultProxyFields
              state={proxyState} check={proxyCheck} onChange={handleProxyChange}
              testSection={isSimple ? undefined : (
                <PelagoCredentialVaultTestSection
                  entryId={editing?.id} loginIdentifier={details.loginIdentifier}
                  secretValue={secret.value} secondarySecret={secondary.value}
                  secretRevision={secret.revision} secondaryRevision={secondary.revision}
                  clearSecret={secret.isCleared} clearSecondary={secondary.isCleared}
                  proxyPayload={proxyPayload} proxyReady={proxyState.proxyEnabled && proxyCheck.proxyValid}
                  saving={saving} probe={probe} target={target}
                  onProbeUrlChange={(url) => setProbe((prev) => probeForUrl(prev, url, proxyState.allowReadOnlyGraphql))}
                />
              )}
            />
          </>
        ) : null}
      </div>
      <div className="shrink-0 border-t border-border bg-card/95 px-6 py-3">
        <DialogFooter>
          <Button type="button" variant="ghost" disabled={saving} onClick={onRequestClose}>
            {t('ztc.cards.cancel', 'Cancel')}
          </Button>
          <Button type="submit" disabled={saving || guardCheck.blocked}>
            {saving ? <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden /> : null}
            <span>{editing ? t('ztc.org.saveBtn', 'Save') : t('pelago.vault.saveNewBtn', 'Save Encrypted')}</span>
          </Button>
        </DialogFooter>
      </div>
    </form>
  )
}
