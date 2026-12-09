import { useCallback } from 'react'

// ContextualTourOverlay is retired in v0.1.4 slim mode.
export function useProjectsCollapseAllAnnouncement(_enabled: boolean): (groupKey: string) => void {
  return useCallback(() => {}, [])
}
