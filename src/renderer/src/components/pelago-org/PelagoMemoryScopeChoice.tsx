// Whose memory the page shows: the whole company's, or one department's.
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { PelagoDepartmentRecord } from '../../../../shared/ztc-bots/pelago-department-schema'

export function PelagoMemoryScopeChoice({
  departments,
  deptId,
  onSelect
}: {
  departments: readonly Pick<PelagoDepartmentRecord, 'deptId' | 'name'>[]
  /** Null: the whole company. */
  deptId: string | null
  onSelect: (deptId: string | null) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  if (departments.length === 0) {
    return null
  }
  const choices = [
    { id: null, name: t('pelago.memoryScope.company', 'Whole company') },
    ...departments.map(({ deptId: id, name }) => ({ id, name }))
  ]
  return (
    <div
      role="group"
      aria-label={t('pelago.memoryScope.label', 'Whose memory')}
      data-pelago-memory-scope=""
      className="flex flex-wrap items-center gap-1"
    >
      {choices.map(({ id, name }) => (
        <button
          key={id ?? ''}
          type="button"
          aria-pressed={id === deptId}
          onClick={() => onSelect(id)}
          className={cn(
            'h-7 max-w-44 truncate rounded-full px-3 text-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none',
            id === deptId
              ? 'bg-accent font-medium text-accent-foreground'
              : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground'
          )}
        >
          {name}
        </button>
      ))}
    </div>
  )
}
