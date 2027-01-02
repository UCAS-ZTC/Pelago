// One sentence, a few numbers, a thin bar and at most three buttons.
import type { DataMoveAct, DataMoveView } from '../../../../shared/app-lifecycle/data-move-view'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'

export function DataMovePanel({
  view,
  onAct
}: {
  view: DataMoveView
  onAct: (act: DataMoveAct) => void
}): React.JSX.Element {
  const isCounted = typeof view.percent === 'number'
  return (
    <main className="flex h-screen flex-col bg-background px-10 pb-8 pt-9 text-foreground select-none">
      <h1 className="text-base font-medium text-balance">{view.title}</h1>
      <p
        aria-live="polite"
        className="mt-2 text-sm leading-relaxed text-pretty text-muted-foreground"
      >
        {view.text}
      </p>
      {view.facts.length > 0 ? (
        <dl className="mt-6 grid grid-cols-[auto_1fr] gap-x-8 gap-y-2 text-sm">
          {view.facts.map(({ label, value }) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="truncate tabular-nums" title={value}>
                {value}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      {view.percent !== undefined ? (
        <div className="mt-8">
          <div
            role="progressbar"
            aria-label={view.title}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={view.percent ?? undefined}
            className="h-1 overflow-hidden rounded-full bg-muted"
          >
            <div
              className={cn(
                'h-full rounded-full bg-primary',
                isCounted
                  ? 'transition-[width] motion-reduce:transition-none'
                  : 'w-1/4 animate-pulse motion-reduce:animate-none'
              )}
              style={isCounted ? { width: `${view.percent}%` } : undefined}
            />
          </div>
          <p className="mt-2 h-4 text-xs tabular-nums text-muted-foreground">{view.progress}</p>
        </div>
      ) : null}
      <div className="mt-auto flex flex-row-reverse justify-start gap-2">
        {view.buttons.map(({ act, label }, index) => (
          <Button
            key={act}
            type="button"
            size="sm"
            variant={index === 0 && act !== 'hold' ? 'default' : 'ghost'}
            onClick={() => onAct(act)}
          >
            {label}
          </Button>
        ))}
      </div>
    </main>
  )
}
