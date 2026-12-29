// Right-side slide-over drawer to create, edit, or delete a cross-provider Route Group.
import React, { useRef, useState } from 'react'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import type {
  ModelFabricProvider,
  ModelFabricRouteGroup
} from '../../../../../../shared/model-fabric/model-fabric-schemas'
import { PelagoModelFabricRouteGroupForm } from './PelagoModelFabricRouteGroupForm'
import { usePelagoUnsavedConfirm } from './use-pelago-unsaved-confirm'
import type { ZtcSharedRuntimeTarget } from './ztc-shared-bot-client'

export function PelagoModelFabricRouteGroupSheet(props: {
  open: boolean
  group: ModelFabricRouteGroup | null
  targetKey: string
  providers: readonly ModelFabricProvider[]
  existingIds: ReadonlySet<string>
  target?: ZtcSharedRuntimeTarget
  offline?: boolean
  onOpenChange: (open: boolean) => void
  onSaved: (next: ModelFabricRouteGroup) => void
  onDeleted: (id: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const confirmDiscard = usePelagoUnsavedConfirm()
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const dirtyRef = useRef(false)
  const confirmingRef = useRef(false)
  const busy = saving || deleting

  const requestClose = async () => {
    if (busy || confirmingRef.current) {
      return
    }
    if (!dirtyRef.current) {
      props.onOpenChange(false)
      return
    }
    confirmingRef.current = true
    await runWithFinally(
      async () => {
        const ok = await confirmDiscard({
          title: t('pelago.modelFabric.groups.discardTitle', 'Discard unsaved model group changes?'),
          description: t(
            'pelago.modelFabric.groups.discardDesc',
            'Your unsaved switching rules and selected models will be lost.'
          )
        })
        if (ok) {
          dirtyRef.current = false
          props.onOpenChange(false)
        }
      },
      () => {
        confirmingRef.current = false
      }
    )
  }

  const guardCloseEvent = (event: { preventDefault: () => void }) => {
    if (busy || dirtyRef.current) {
      event.preventDefault()
      void requestClose()
    }
  }

  return (
    <Sheet
      open={props.open}
      onOpenChange={(next) => (next ? props.onOpenChange(true) : void requestClose())}
    >
      <SheetContent
        side="right"
        showCloseButton={false}
        onEscapeKeyDown={guardCloseEvent}
        onPointerDownOutside={guardCloseEvent}
        className="sm:max-w-[min(640px,92vw)]"
      >
        {props.open ? (
          <PelagoModelFabricRouteGroupForm
            key={`${props.targetKey}:${props.group?.id ?? '__new__'}`}
            group={props.group}
            providers={props.providers}
            existingIds={props.existingIds}
            target={props.target}
            offline={props.offline}
            saving={saving}
            deleting={deleting}
            onSavingChange={setSaving}
            onDeletingChange={setDeleting}
            onDirtyChange={(dirty) => {
              dirtyRef.current = dirty
            }}
            onSaved={props.onSaved}
            onDeleted={props.onDeleted}
            onRequestClose={() => void requestClose()}
            onForceClose={() => {
              dirtyRef.current = false
              props.onOpenChange(false)
            }}
          />
        ) : (
          <>
            <SheetTitle className="sr-only">
              {t('pelago.modelFabric.groups.createTitle', 'New model group')}
            </SheetTitle>
            <SheetDescription className="sr-only">
              {t('pelago.modelFabric.groups.settingsTitle', 'How models are picked')}
            </SheetDescription>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}
