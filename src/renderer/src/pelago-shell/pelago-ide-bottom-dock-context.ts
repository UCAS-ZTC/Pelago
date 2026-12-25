// Context indicating whether a terminal workbench renders inside the Engineering IDE integrated bottom dock.
import { createContext, useContext } from 'react'

export const PelagoIdeBottomDockContext = createContext(false)

export function useIsInPelagoIdeBottomDock(): boolean {
  return useContext(PelagoIdeBottomDockContext)
}
