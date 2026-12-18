type StatCardProps = {
  label: string
  value: string
  icon: React.ReactNode
}

export function StatCard({ label, value, icon }: StatCardProps): React.JSX.Element {
  const valueSizeClass = value.length > 10 ? 'text-sm sm:text-base' : 'text-base sm:text-lg'
  return (
    <div className="flex items-center gap-3 rounded-xl border border-border bg-card px-4 py-3 shadow-xs">
      <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted/60 text-muted-foreground">
        {icon}
      </div>
      <div className="min-w-0 flex-1">
        <p
          title={value}
          className={`truncate whitespace-nowrap font-semibold leading-tight tabular-nums text-foreground ${valueSizeClass}`}
        >
          {value}
        </p>
        <p className="truncate text-xs text-muted-foreground" title={label}>
          {label}
        </p>
      </div>
    </div>
  )
}
