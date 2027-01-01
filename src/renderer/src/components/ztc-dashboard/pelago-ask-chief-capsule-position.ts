import {
  DEFAULT_FLOATING_POSITION,
  createFloatingPositionStore,
  type FloatingPosition
} from '@/lib/overlay-interaction/floating-drag/floating-position-store'

export const ASK_CHIEF_CAPSULE_POSITION_STORAGE_KEY = 'pelago.home.askChiefCapsule.position.v1'
export const DEFAULT_ASK_CHIEF_CAPSULE_POSITION: FloatingPosition = DEFAULT_FLOATING_POSITION

const capsulePositionStore = createFloatingPositionStore({
  storageKey: ASK_CHIEF_CAPSULE_POSITION_STORAGE_KEY,
  defaultPosition: DEFAULT_ASK_CHIEF_CAPSULE_POSITION
})

export const getAskChiefCapsulePosition = capsulePositionStore.get
export const reloadAskChiefCapsulePosition = capsulePositionStore.reload
export const setAskChiefCapsulePosition = capsulePositionStore.set
export const useAskChiefCapsulePosition = capsulePositionStore.usePosition
