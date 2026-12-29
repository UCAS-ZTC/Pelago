// Identity, description, port, and publicBaseUrl settings form extracted from PelagoA2aServerCard.
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoA2aStatusSnapshot } from '../../../../shared/pelago-a2a/pelago-a2a-contract'
import { isSafePublicBaseUrl } from '../../../../shared/pelago-a2a/pelago-a2a-schemas'

export function PelagoA2aServerSettingsFields({
  server,
  busy,
  offline,
  onSave
}: {
  server: PelagoA2aStatusSnapshot['server']
  busy: boolean
  offline: boolean
  onSave: (patch: {
    companyName: string
    companyDescription: string
    port: number
    publicBaseUrl: string | null
  }) => Promise<boolean>
}): React.JSX.Element {
  const t = useTranslate()
  const [companyNameDraft, setCompanyNameDraft] = useState<string | null>(null)
  const [companyDescDraft, setCompanyDescDraft] = useState<string | null>(null)
  const [portDraft, setPortDraft] = useState<string | null>(null)
  const [publicBaseDraft, setPublicBaseDraft] = useState<string | null>(null)

  const companyName = companyNameDraft ?? server.companyName
  const companyDescription = companyDescDraft ?? server.companyDescription
  const portInput = portDraft ?? String(server.port)
  const publicBaseUrl = publicBaseDraft ?? server.publicBaseUrl ?? ''

  const handleSave = () => {
    const trimmedName = companyName.trim()
    if (!trimmedName) {
      return
    }
    const rawPort = portInput.trim()
    if (!/^\d+$/.test(rawPort)) {
      toast.error(t('pelago.a2a.invalidPort', 'Port must be an integer between 0 and 65535.'))
      return
    }
    const parsedPort = Number(rawPort)
    if (!Number.isInteger(parsedPort) || parsedPort < 0 || parsedPort > 65_535) {
      toast.error(t('pelago.a2a.invalidPort', 'Port must be an integer between 0 and 65535.'))
      return
    }
    const trimmedPublicBase = publicBaseUrl.trim()
    if (
      trimmedPublicBase &&
      (trimmedPublicBase.length > 300 || !isSafePublicBaseUrl(trimmedPublicBase))
    ) {
      toast.error(
        t(
          'pelago.a2a.invalidPublicBaseUrl',
          'Public Base URL must be a clean http(s):// origin without credentials, query, or fragment.'
        )
      )
      return
    }
    void onSave({
      companyName: trimmedName,
      companyDescription: companyDescription.trim().slice(0, 500),
      port: parsedPort,
      publicBaseUrl: trimmedPublicBase ? trimmedPublicBase.replace(/\/+$/, '') : null
    }).then((ok) => {
      if (ok) {
        setCompanyNameDraft(null)
        setCompanyDescDraft(null)
        setPortDraft(null)
        setPublicBaseDraft(null)
      }
    })
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-1 gap-2 @md:grid-cols-3">
        <label className="flex flex-col gap-1 @md:col-span-2">
          <span className="text-3xs text-muted-foreground">
            {t('pelago.a2a.companyNameLabel', 'Agent Card Organization Name')}
          </span>
          <Input
            density="compact"
            value={companyName}
            onChange={(e) => setCompanyNameDraft(e.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-3xs text-muted-foreground">
            {t('pelago.a2a.portLabel', 'Port')}
          </span>
          <Input
            variant="code"
            density="compact"
            type="number"
            min={0}
            max={65535}
            value={portInput}
            onChange={(e) => setPortDraft(e.target.value)}
          />
        </label>
      </div>

      <div className="grid grid-cols-1 gap-2 @sm:grid-cols-2">
        <label className="flex flex-col gap-1">
          <span className="text-3xs text-muted-foreground">
            {t(
              'pelago.a2a.publicBaseUrlLabel',
              'Public Base URL (optional reverse proxy / Tailscale)'
            )}
          </span>
          <Input
            variant="code"
            density="compact"
            value={publicBaseUrl}
            placeholder="https://a2a.example.com"
            onChange={(e) => setPublicBaseDraft(e.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-3xs text-muted-foreground">
            {t('pelago.a2a.companyDescLabel', 'Organization Description (optional)')}
          </span>
          <div className="flex items-center gap-1.5">
            <Input
              density="compact"
              className="flex-1"
              value={companyDescription}
              placeholder={t(
                'pelago.a2a.companyDescPlaceholder',
                'Local-first verified AI team (A2A read-only skills)'
              )}
              onChange={(e) => setCompanyDescDraft(e.target.value)}
            />
            <Button
              size="xs"
              variant="outline"
              disabled={busy || offline || !companyName.trim()}
              onClick={handleSave}
            >
              {t('pelago.common.save', 'Save')}
            </Button>
          </div>
        </label>
      </div>
    </div>
  )
}
