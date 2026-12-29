// Encrypted API key single & batch add form mounted at the bottom of PelagoModelFabricKeyList.
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Eye, EyeOff, ListPlus, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  MAX_BATCH_API_KEYS_INPUT_CHARS,
  classifyPastedKeyText,
  parseBatchApiKeys,
  scrubSubmittedSecrets
} from '../../../../../../shared/model-fabric/model-fabric-batch-keys'
import {
  MODEL_FABRIC_MAX_KEYS_PER_PROVIDER,
  type ModelFabricProvider
} from '../../../../../../shared/model-fabric/model-fabric-schemas'
import { addModelFabricKey } from './pelago-model-fabric-client'
import { DESTRUCTIVE_TEXT_CLASS, localizeKeyValidationError } from './pelago-model-fabric-labels'
import type { ZtcSharedRuntimeTarget } from './ztc-shared-bot-client'

export function PelagoModelFabricKeyAddForm({
  provider,
  target,
  locked,
  runAction,
  onUpdated
}: {
  provider: ModelFabricProvider
  target?: ZtcSharedRuntimeTarget
  locked: boolean
  runAction: (fn: () => Promise<void>) => Promise<void>
  onUpdated: (next: ModelFabricProvider) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [label, setLabel] = useState('')
  const [secret, setSecret] = useState('')
  const [batchMode, setBatchMode] = useState(false)
  const [revealBatchKeys, setRevealBatchKeys] = useState(false)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const remainingCap = Math.max(0, MODEL_FABRIC_MAX_KEYS_PER_PROVIDER - provider.keys.length)
  const parsed = useMemo(() => parseBatchApiKeys(secret, remainingCap), [secret, remainingCap])
  const errText = parsed.invalidLine
    ? batchMode || parsed.keys.length > 0
      ? t('pelago.modelFabric.keys.batchLineError', 'Line {{line}}: {{error}}', {
          line: parsed.invalidLine.line,
          error: localizeKeyValidationError(t, parsed.invalidLine.error)
        })
      : localizeKeyValidationError(t, parsed.invalidLine.error)
    : parsed.overLimit
      ? t('pelago.modelFabric.keys.batchLimitError', 'At most {{max}} keys per provider.', {
          max: MODEL_FABRIC_MAX_KEYS_PER_PROVIDER
        })
      : null
  const invalid = Boolean(parsed.invalidLine || parsed.overLimit)

  const handleToggleBatchMode = () => {
    setRevealBatchKeys(false)
    if (batchMode) {
      setSecret(parsed.keys[0] ?? '')
    }
    setBatchMode((prev) => !prev)
  }

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    if (parsed.keys.length === 0 || invalid) {
      if (errText) {
        toast.error(errText)
      }
      return
    }
    const keysToAdd = parsed.keys
    const prefix = label.trim()
    void runAction(async () => {
      let latest = provider
      for (let i = 0; i < keysToAdd.length; i += 1) {
        if (!mountedRef.current) {
          return
        }
        const keyLabel =
          keysToAdd.length === 1
            ? prefix ||
              t('pelago.modelFabric.keys.defaultNumberedLabel', 'Key #{{index}}', {
                index: latest.keys.length + 1
              })
            : prefix
              ? `${prefix} #${i + 1}`
              : t('pelago.modelFabric.keys.defaultNumberedLabel', 'Key #{{index}}', {
                  index: latest.keys.length + 1
                })
        try {
          const res = await addModelFabricKey(
            { providerId: provider.id, label: keyLabel, secret: keysToAdd[i], enabled: true },
            target
          )
          latest = res.provider
        } catch (err) {
          if (mountedRef.current && i > 0) {
            onUpdated(latest)
            setSecret(keysToAdd.slice(i).join('\n'))
          }
          const safeMsg = scrubSubmittedSecrets(
            err instanceof Error
              ? err.message
              : t('pelago.modelFabric.keys.actionFailed', 'Could not update API key.'),
            keysToAdd
          )
          throw new Error(safeMsg)
        }
      }
      if (!mountedRef.current) {
        return
      }
      setLabel('')
      setSecret('')
      setBatchMode(false)
      setRevealBatchKeys(false)
      onUpdated(latest)
      toast.success(
        keysToAdd.length > 1
          ? t('pelago.modelFabric.keys.batchAdded', '{{count}} API keys encrypted and added.', {
              count: keysToAdd.length
            })
          : t('pelago.modelFabric.keys.added', 'API key encrypted and added.')
      )
    })
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-1.5 pt-1">
      <div className="flex items-center justify-between gap-2">
        <span className="text-3xs text-muted-foreground">
          {batchMode
            ? t(
                'pelago.modelFabric.keys.batchHint',
                'Paste one API key per line (up to {{cap}} more).',
                { cap: remainingCap }
              )
            : t('pelago.modelFabric.keys.addHint', 'Add a key or paste multiple lines.')}
        </span>
        <div className="flex items-center gap-1.5">
          {parsed.keys.length > 1 ? (
            <Badge variant="secondary">
              <span className="text-3xs tabular-nums">
                {t('pelago.modelFabric.keys.batchCount', '{{count}} keys ready', {
                  count: parsed.keys.length
                })}
              </span>
            </Badge>
          ) : null}
          {batchMode ? (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={locked}
              onClick={() => setRevealBatchKeys((prev) => !prev)}
            >
              {revealBatchKeys ? (
                <EyeOff className="size-3" aria-hidden />
              ) : (
                <Eye className="size-3" aria-hidden />
              )}
              <span>
                {revealBatchKeys
                  ? t('pelago.modelFabric.keys.hideBtn', 'Hide')
                  : t('pelago.modelFabric.keys.showBtn', 'Show')}
              </span>
            </Button>
          ) : null}
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={locked}
            onClick={handleToggleBatchMode}
          >
            <ListPlus className="size-3" aria-hidden />
            <span>
              {batchMode
                ? t('pelago.modelFabric.keys.singleModeBtn', 'Single key')
                : t('pelago.modelFabric.keys.batchModeBtn', 'Batch paste')}
            </span>
          </Button>
        </div>
      </div>

      {batchMode ? (
        <div className="space-y-1.5">
          <textarea
            id={`pmf-key-secret-${provider.id}`}
            rows={3}
            maxLength={MAX_BATCH_API_KEYS_INPUT_CHARS}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            data-1p-ignore="true"
            data-lpignore="true"
            spellCheck={false}
            disabled={locked}
            aria-label={t('pelago.modelFabric.keys.secretField', 'API key')}
            aria-invalid={Boolean(errText) || undefined}
            value={secret}
            placeholder={t(
              'pelago.modelFabric.keys.batchPlaceholder',
              'Paste one or more API keys (one per line, all encrypted at rest)…'
            )}
            onChange={(e) => setSecret(e.target.value)}
            className={cn(
              'flex min-h-18 w-full rounded-md border border-input bg-background px-2.5 py-1.5 font-mono text-xs text-foreground shadow-2xs transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50',
              !revealBatchKeys && '[-webkit-text-security:disc]'
            )}
          />
          <div className="flex items-center justify-between gap-2">
            <Input
              id={`pmf-key-label-${provider.id}`}
              density="compact"
              maxLength={80}
              disabled={locked}
              aria-label={t('pelago.modelFabric.keys.labelField', 'Key label')}
              value={label}
              placeholder={t(
                'pelago.modelFabric.keys.batchPrefixPlaceholder',
                'Optional label prefix (e.g. Pool A)'
              )}
              onChange={(e) => setLabel(e.target.value)}
            />
            <Button
              type="submit"
              size="xs"
              variant="secondary"
              disabled={locked || parsed.keys.length === 0 || invalid}
            >
              <Plus className="size-3.5" aria-hidden />
              <span>
                {parsed.keys.length > 1
                  ? t('pelago.modelFabric.keys.addBatchBtn', 'Add {{count}} keys', {
                      count: parsed.keys.length
                    })
                  : t('pelago.modelFabric.keys.addBtn', 'Add key')}
              </span>
            </Button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-[8.5rem_minmax(0,1fr)_auto]">
          <div className="min-w-0">
            <Label htmlFor={`pmf-key-label-${provider.id}`} className="sr-only">
              {t('pelago.modelFabric.keys.labelField', 'Key label')}
            </Label>
            <Input
              id={`pmf-key-label-${provider.id}`}
              density="compact"
              maxLength={80}
              disabled={locked}
              value={label}
              placeholder={t('pelago.modelFabric.keys.labelPlaceholder', 'Label (e.g. Primary)')}
              onChange={(e) => setLabel(e.target.value)}
            />
          </div>
          <div className="min-w-0">
            <Label htmlFor={`pmf-key-secret-${provider.id}`} className="sr-only">
              {t('pelago.modelFabric.keys.secretField', 'API key')}
            </Label>
            <Input
              id={`pmf-key-secret-${provider.id}`}
              type="password"
              density="compact"
              autoComplete="new-password"
              autoCorrect="off"
              autoCapitalize="off"
              data-1p-ignore="true"
              data-lpignore="true"
              spellCheck={false}
              disabled={locked}
              aria-invalid={Boolean(errText) || undefined}
              value={secret}
              placeholder={t(
                'pelago.modelFabric.keys.secretPlaceholder',
                'sk-... (stored encrypted)'
              )}
              onPaste={(e) => {
                const pasted = e.clipboardData.getData('text')
                if (/[\r\n]/.test(pasted) || pasted.length > MAX_BATCH_API_KEYS_INPUT_CHARS) {
                  e.preventDefault()
                  const classified = classifyPastedKeyText(pasted)
                  if (classified.mode === 'batch') {
                    setRevealBatchKeys(false)
                    setBatchMode(true)
                    setSecret(classified.text)
                  } else {
                    setSecret(classified.text)
                  }
                }
              }}
              onChange={(e) => setSecret(e.target.value)}
            />
          </div>
          <Button
            type="submit"
            size="xs"
            variant="secondary"
            disabled={locked || parsed.keys.length === 0 || invalid}
          >
            <Plus className="size-3.5" aria-hidden />
            <span>{t('pelago.modelFabric.keys.addBtn', 'Add key')}</span>
          </Button>
        </div>
      )}
      {errText ? (
        <p role="alert" className={cn('text-3xs', DESTRUCTIVE_TEXT_CLASS)}>
          {errText}
        </p>
      ) : null}
    </form>
  )
}
