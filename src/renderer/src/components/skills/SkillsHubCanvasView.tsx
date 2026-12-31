// Company Desk hub canvas layout for SkillsPage with pinned toolbar/selection bar and RailPage container context.
import { useRef, type ReactNode } from 'react'
import { cn } from '@/lib/class-names'
import { RAIL_PAGE_GUTTER_X, RailPageRootProvider, RailPageScroll } from '../rail-page/RailPage'

export function SkillsHubCanvasView({
  header,
  statusBands,
  listBody,
  dialogs
}: {
  header: ReactNode
  statusBands: ReactNode
  listBody: ReactNode
  dialogs: ReactNode
}): React.JSX.Element {
  const hubCanvasRootRef = useRef<HTMLElement | null>(null)
  return (
    <RailPageRootProvider rootRef={hubCanvasRootRef}>
      <main
        ref={hubCanvasRootRef}
        data-skills-page-hub-canvas="true"
        className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-background text-foreground [--rail-page-gutter:24px] @max-[40rem]/rail-page:[--rail-page-gutter:16px]"
      >
        <div
          className={cn(
            'mx-auto w-full max-w-[min(108rem,100%)] shrink-0 pt-4 pb-2',
            RAIL_PAGE_GUTTER_X
          )}
        >
          {header}
        </div>
        <RailPageScroll
          as="section"
          className="scrollbar-sleek flex min-h-0 flex-1 flex-col overflow-y-auto"
        >
          <div
            className={cn(
              'mx-auto flex min-h-full w-full max-w-[min(108rem,100%)] min-w-0 shrink-0 grow flex-col gap-3.5 pb-4 pt-1.5',
              RAIL_PAGE_GUTTER_X
            )}
            data-skills-page-list="true"
          >
            {statusBands}
            {listBody}
          </div>
        </RailPageScroll>
        {dialogs}
      </main>
    </RailPageRootProvider>
  )
}
