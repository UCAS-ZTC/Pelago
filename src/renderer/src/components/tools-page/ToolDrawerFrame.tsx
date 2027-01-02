// The drawer of a tool: beside the list where the window is wide enough, else over its right half. It starts below the
// title bar and never locks the window, so the buttons of the window stay free.
import { useEffect, useRef } from 'react'
import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { useTranslate } from '@/i18n/use-translate'
import { ToolDot, ToolIcon, useToolKindWords, type ToolsRowState } from './ToolSign'
import { nameOfRow, type ToolsRow } from './tools-list-rows'

export function ToolDrawerFrame({
  row,
  state,
  isBeside,
  onClose,
  footer,
  children
}: {
  row: ToolsRow
  state: ToolsRowState
  isBeside: boolean
  onClose: () => void
  footer?: React.ReactNode
  children: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const kindWords = useToolKindWords()
  const heading = useRef<HTMLHeadingElement>(null)
  const name = nameOfRow(row)
  useEffect(() => {
    if (isBeside) {
      heading.current?.focus()
    }
  }, [isBeside])
  const title = (
    <h2 ref={heading} tabIndex={-1} className="min-w-0 truncate text-xl font-semibold outline-none" title={name}>
      {name}
    </h2>
  )
  const inside = (
    <>
      <header className="flex shrink-0 items-start gap-4 px-8 pt-7 pb-5">
        <ToolIcon row={row} className="mt-2 size-8 text-primary" />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-4">
            {isBeside ? title : <SheetTitle asChild>{title}</SheetTitle>}
            <span className="shrink-0 text-[13px]">
              <ToolDot state={state} />
            </span>
          </div>
          <p className="mt-1 text-[13px] text-muted-foreground">{kindWords(row)}</p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon-toolbar"
          aria-label={t('pelago.tools.close', 'Close')}
          onClick={onClose}
        >
          <X aria-hidden />
        </Button>
      </header>
      <div className="scrollbar-sleek flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-8 pb-6">{children}</div>
      {footer ? (
        <footer className="flex h-18 shrink-0 items-center gap-2.5 border-t border-border/70 px-8">{footer}</footer>
      ) : null}
    </>
  )
  if (isBeside) {
    return (
      <section
        aria-label={name}
        data-tool-drawer="beside"
        className="sticky top-0 flex h-[calc(100dvh-6rem)] w-152 shrink-0 flex-col overflow-hidden rounded-2xl border border-border bg-card"
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !event.defaultPrevented) {
            onClose()
          }
        }}
      >
        {inside}
      </section>
    )
  }
  return (
    <Sheet open modal={false} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side="right"
        showCloseButton={false}
        aria-describedby={undefined}
        data-tool-drawer="over"
        className="top-11 h-auto w-full sm:max-w-[min(38rem,92vw)]"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          heading.current?.focus()
        }}
        // A click on another row opens that row; only its own button and Escape close the drawer.
        onInteractOutside={(event) => event.preventDefault()}
      >
        {inside}
      </SheetContent>
    </Sheet>
  )
}
