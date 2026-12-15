import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useTranslate } from '@/i18n/use-translate'

type CredentialStatusSummary = {
  hasStoredCredential: boolean
  apiBaseUrl: string | null
  source: 'environment' | 'stored' | 'none'
}

export function AzureDevOpsCredentialForm({
  onSaved
}: {
  onSaved: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const mountedRef = useMountedRef()
  const api = window.api?.azureDevOps
  const [status, setStatus] = useState<CredentialStatusSummary | null>(null)
  const [pat, setPat] = useState('')
  const [apiBaseUrl, setApiBaseUrl] = useState('')
  const [saving, setSaving] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [savedNotice, setSavedNotice] = useState(false)

  const loadStatus = useCallback(async () => {
    if (!api) {
      return
    }
    try {
      const next = await api.credentialStatus()
      if (mountedRef.current) {
        setStatus(next)
        if (next.apiBaseUrl) {
          setApiBaseUrl((prev) => (prev ? prev : next.apiBaseUrl ?? ''))
        }
      }
    } catch {
      // Ignore unavailable runtime status checks.
    }
  }, [api, mountedRef])

  useEffect(() => {
    void loadStatus()
  }, [loadStatus])

  if (!api) {
    return null
  }

  const handleSave = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    const trimmedPat = pat.trim()
    if (!trimmedPat) {
      setError(
        t(
          'settings.integrations.azureDevOps.tokenRequired',
          'Enter an Azure DevOps personal access token.'
        )
      )
      return
    }
    setError(null)
    setSavedNotice(false)
    setSaving(true)
    try {
      const result = await api.saveCredential({
        pat: trimmedPat,
        apiBaseUrl: apiBaseUrl.trim() || null
      })
      if (!mountedRef.current) {
        return
      }
      if (!result.ok) {
        setError(result.error)
        return
      }
      setStatus(result.status)
      setPat('')
      setSavedNotice(true)
      onSaved()
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : 'Failed to save Azure DevOps token.')
      }
    } finally {
      if (mountedRef.current) {
        setSaving(false)
      }
    }
  }

  const handleClear = async (): Promise<void> => {
    setError(null)
    setSavedNotice(false)
    setClearing(true)
    try {
      await api.clearCredential()
      await loadStatus()
      if (mountedRef.current) {
        setPat('')
        setApiBaseUrl('')
        onSaved()
      }
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : 'Failed to clear Azure DevOps token.')
      }
    } finally {
      if (mountedRef.current) {
        setClearing(false)
      }
    }
  }

  return (
    <form onSubmit={(event) => void handleSave(event)} className="space-y-2">
      <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center">
        <Input
          type="password"
          variant="code"
          autoComplete="off"
          value={pat}
          onChange={(event) => {
            setPat(event.target.value)
            if (error) {
              setError(null)
            }
          }}
          placeholder={
            status?.hasStoredCredential
              ? t(
                  'settings.integrations.azureDevOps.replaceTokenPlaceholder',
                  'Saved locally (enter new PAT to replace)'
                )
              : t(
                  'settings.integrations.azureDevOps.tokenPlaceholder',
                  'Azure DevOps Personal Access Token'
                )
          }
          aria-label={t('settings.integrations.azureDevOps.tokenLabel', 'Azure DevOps token')}
          className="h-8"
        />
        <Input
          type="text"
          variant="code"
          value={apiBaseUrl}
          onChange={(event) => {
            setApiBaseUrl(event.target.value)
            if (error) {
              setError(null)
            }
          }}
          placeholder={t(
            'settings.integrations.azureDevOps.baseUrlPlaceholder',
            'Optional API URL (https://dev.azure.com/org)'
          )}
          aria-label={t('settings.integrations.azureDevOps.baseUrlLabel', 'Azure DevOps API URL')}
          className="h-8"
        />
        <Button type="submit" size="sm" variant="secondary" disabled={saving || clearing}>
          {t('settings.integrations.azureDevOps.saveToken', 'Save token')}
        </Button>
        {status?.hasStoredCredential ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={saving || clearing}
            onClick={() => void handleClear()}
          >
            {t('settings.integrations.azureDevOps.clearToken', 'Clear')}
          </Button>
        ) : null}
      </div>
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
      {savedNotice ? (
        <p className="text-xs text-muted-foreground">
          {t(
            'settings.integrations.azureDevOps.savedEncryptedLocally',
            'Saved encrypted locally. Re-checking Azure DevOps status...'
          )}
        </p>
      ) : null}
    </form>
  )
}

export function GiteaCredentialForm({
  onSaved
}: {
  onSaved: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const mountedRef = useMountedRef()
  const api = window.api?.gitea
  const [status, setStatus] = useState<CredentialStatusSummary | null>(null)
  const [token, setToken] = useState('')
  const [saving, setSaving] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [savedNotice, setSavedNotice] = useState(false)

  const loadStatus = useCallback(async () => {
    if (!api) {
      return
    }
    try {
      const next = await api.credentialStatus()
      if (mountedRef.current) {
        setStatus(next)
      }
    } catch {
      // Ignore unavailable runtime status checks.
    }
  }, [api, mountedRef])

  useEffect(() => {
    void loadStatus()
  }, [loadStatus])

  if (!api) {
    return null
  }

  const handleSave = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    const trimmed = token.trim()
    if (!trimmed) {
      setError(
        t('settings.integrations.gitea.tokenRequired', 'Enter a Gitea personal access token.')
      )
      return
    }
    setError(null)
    setSavedNotice(false)
    setSaving(true)
    try {
      const result = await api.saveCredential({ token: trimmed })
      if (!mountedRef.current) {
        return
      }
      if (!result.ok) {
        setError(result.error)
        return
      }
      setStatus(result.status)
      setToken('')
      setSavedNotice(true)
      onSaved()
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : 'Failed to save Gitea token.')
      }
    } finally {
      if (mountedRef.current) {
        setSaving(false)
      }
    }
  }

  const handleClear = async (): Promise<void> => {
    setError(null)
    setSavedNotice(false)
    setClearing(true)
    try {
      await api.clearCredential()
      await loadStatus()
      if (mountedRef.current) {
        setToken('')
        onSaved()
      }
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : 'Failed to clear Gitea token.')
      }
    } finally {
      if (mountedRef.current) {
        setClearing(false)
      }
    }
  }

  return (
    <form onSubmit={(event) => void handleSave(event)} className="space-y-1.5">
      <div className="flex items-center gap-2">
        <Input
          type="password"
          variant="code"
          autoComplete="off"
          value={token}
          onChange={(event) => {
            setToken(event.target.value)
            if (error) {
              setError(null)
            }
          }}
          placeholder={
            status?.hasStoredCredential
              ? t(
                  'settings.integrations.gitea.replaceTokenPlaceholder',
                  'Token saved locally (enter new token to replace)'
                )
              : t('settings.integrations.gitea.tokenPlaceholder', 'Gitea Personal Access Token')
          }
          aria-label={t('settings.integrations.gitea.tokenLabel', 'Gitea personal access token')}
          className="h-8"
        />
        <Button type="submit" size="sm" variant="secondary" disabled={saving || clearing}>
          {t('settings.integrations.gitea.saveToken', 'Save token')}
        </Button>
        {status?.hasStoredCredential ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={saving || clearing}
            onClick={() => void handleClear()}
          >
            {t('settings.integrations.gitea.clearToken', 'Clear')}
          </Button>
        ) : null}
      </div>
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
      {savedNotice ? (
        <p className="text-xs text-muted-foreground">
          {t(
            'settings.integrations.gitea.savedEncryptedLocally',
            'Saved encrypted locally. Re-checking Gitea status...'
          )}
        </p>
      ) : null}
    </form>
  )
}
