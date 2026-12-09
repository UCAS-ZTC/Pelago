// Encrypted API key add form mounted at the bottom of PelagoModelFabricKeyList.
import React, { useState } from 'react'
import { Plus } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  validateRawApiKey,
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
  const rawErr = secret.length > 0 ? validateRawApiKey(secret) : null
  const errText = rawErr ? localizeKeyValidationError(t, rawErr) : null

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault()
    const validationErr = validateRawApiKey(secret)
    if (validationErr) {
      toast.error(localizeKeyValidationError(t, validationErr))
      return
    }
    void runAction(async () => {
      const res = await addModelFabricKey(
        {
          providerId: provider.id,
          label:
            label.trim() ||
            t('pelago.modelFabric.keys.defaultNumberedLabel', 'Key #{{index}}', {
              index: provider.keys.length + 1
            }),
          secret: secret.trim(),
          enabled: true
        },
        target
      )
      setLabel('')
      setSecret('')
      onUpdated(res.provider)
      toast.success(t('pelago.modelFabric.keys.added', 'API key encrypted and added.'))
    })
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-1.5 pt-1">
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
            spellCheck={false}
            disabled={locked}
            aria-invalid={Boolean(errText) || undefined}
            value={secret}
            placeholder={t(
              'pelago.modelFabric.keys.secretPlaceholder',
              'sk-... (encrypted at rest)'
            )}
            onChange={(e) => setSecret(e.target.value)}
          />
        </div>
        <Button
          type="submit"
          size="xs"
          variant="secondary"
          disabled={locked || !secret.trim() || Boolean(rawErr)}
        >
          <Plus className="size-3.5" aria-hidden />
          <span>{t('pelago.modelFabric.keys.addBtn', 'Add key')}</span>
        </Button>
      </div>
      {errText ? (
        <p role="alert" className={cn('text-3xs', DESTRUCTIVE_TEXT_CLASS)}>
          {errText}
        </p>
      ) : null}
    </form>
  )
}
