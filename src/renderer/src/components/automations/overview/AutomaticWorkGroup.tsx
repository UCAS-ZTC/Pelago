/** A labelled group of rows, drawn like the scheduled tasks' groups above it. */
export function AutomaticWorkGroup({
  id,
  label,
  count,
  note,
  isFirst = false,
  children
}: {
  id: string
  label: string
  count: number
  note?: string
  isFirst?: boolean
  children: React.ReactNode
}): React.JSX.Element {
  const labelId = `automatic-work-group-${id}`
  return (
    <div
      role="group"
      aria-labelledby={labelId}
      className={isFirst ? undefined : 'border-t border-border/50'}
    >
      <div className="sticky left-0 w-fit px-(--rail-page-gutter) pb-1 pt-3 text-xs">
        <span id={labelId} className="font-semibold text-muted-foreground">
          {label}
        </span>
        <span className="ml-1.5 text-muted-foreground tabular-nums">
          <span aria-hidden="true">· </span>
          {count}
        </span>
        {note ? <span className="ml-3 text-muted-foreground">{note}</span> : null}
      </div>
      <div className="divide-y divide-border/50">{children}</div>
    </div>
  )
}
