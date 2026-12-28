// Connects a model in the setup guide; if it cannot be used yet, opens its settings to fix it there.
import { useState } from 'react'
import { PelagoModelFabricAddDialog } from '@/components/settings/bots/ztc-shared/PelagoModelFabricAddDialog'
import { PelagoModelFabricProviderSheet } from '@/components/settings/bots/ztc-shared/PelagoModelFabricProviderSheet'
import {
  checkNeedsSettings,
  type ModelFabricCheck
} from '@/components/settings/bots/ztc-shared/pelago-model-fabric-check'
import { modelFabricTargetKey } from '@/components/settings/bots/ztc-shared/pelago-model-fabric-labels'
import type { ZtcSharedRuntimeTarget } from '@/components/settings/bots/ztc-shared/ztc-shared-bot-client'
import type { ModelFabricProvider } from '../../../../shared/model-fabric/model-fabric-schemas'

const NO_IDS: ReadonlySet<string> = new Set()

export function PelagoWelcomeModelConnect({
  open,
  onOpenChange,
  existingIds = NO_IDS,
  target,
  onChanged
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  existingIds?: ReadonlySet<string>
  target?: ZtcSharedRuntimeTarget
  onChanged?: () => void
}): React.JSX.Element {
  const [toFix, setToFix] = useState<{
    provider: ModelFabricProvider
    check: ModelFabricCheck
  } | null>(null)
  return (
    <>
      <PelagoModelFabricAddDialog
        open={open}
        initialPresetId="openai"
        existingIds={existingIds}
        target={target}
        onOpenChange={onOpenChange}
        onPartialSave={() => onChanged?.()}
        onCreated={(created, check) => {
          onChanged?.()
          if (checkNeedsSettings(check)) {
            setToFix({ provider: created, check })
          }
        }}
      />
      <PelagoModelFabricProviderSheet
        provider={toFix?.provider ?? null}
        initialCheck={toFix?.check}
        targetKey={modelFabricTargetKey(target)}
        inUseCount={0}
        target={target}
        onOpenChange={(next) => {
          if (!next) {
            setToFix(null)
          }
        }}
        onUpdated={(next) => {
          setToFix((prev) => (prev ? { ...prev, provider: next } : null))
          onChanged?.()
        }}
        onDeleted={() => {
          setToFix(null)
          onChanged?.()
        }}
      />
    </>
  )
}
