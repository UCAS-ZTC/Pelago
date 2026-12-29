// The notes on one memory sheet: all are saved together, and any of them can be left out first.
import { useId } from 'react'
import { Checkbox } from '@/components/ui/checkbox'
import { useTranslate } from '@/i18n/use-translate'
import { memorySourceWords } from '@/lib/pelago-memory-source'
import type { PelagoMemoryNote } from '../../../../shared/ztc-bots/pelago-memory-notes'

function NoteText({ note }: { note: PelagoMemoryNote }): React.JSX.Element {
  const t = useTranslate()
  const source = note.sourceLabel ? memorySourceWords(note.sourceLabel, t) : null
  const origin = [note.reason, source].filter(Boolean).join(' \u00b7 ')
  return (
    <span className="min-w-0 flex-1">
      <span className="block break-words text-xs text-foreground">{note.text}</span>
      {origin ? (
        <span className="mt-0.5 block break-words text-2xs text-muted-foreground">{origin}</span>
      ) : null}
    </span>
  )
}

export function PelagoMemoryNotesChoice({
  notes,
  leftOut,
  disabled,
  onChange
}: {
  notes: readonly PelagoMemoryNote[]
  leftOut: ReadonlySet<number>
  disabled: boolean
  onChange: (leftOut: ReadonlySet<number>) => void
}): React.JSX.Element {
  const t = useTranslate()
  const baseId = useId()
  const toggle = (index: number, keep: boolean): void => {
    const next = new Set(leftOut)
    if (keep) {
      next.delete(index)
    } else {
      next.add(index)
    }
    onChange(next)
  }
  return (
    <ul
      aria-label={t('ztc.org.memoryNotes.list', 'Suggested notes')}
      className="flex min-w-0 flex-col gap-1.5 rounded-md bg-background/80 px-2 py-1.5"
    >
      {notes.map((note, index) => {
        const id = `${baseId}-${index}`
        return (
          <li key={id} data-pelago-memory-note={index} className="flex min-w-0 items-start gap-2">
            {notes.length > 1 ? (
              <>
                <Checkbox
                  id={id}
                  className="mt-0.5"
                  checked={!leftOut.has(index)}
                  disabled={disabled}
                  onCheckedChange={(checked) => toggle(index, checked === true)}
                />
                <label htmlFor={id} className="flex min-w-0 flex-1 cursor-pointer">
                  <NoteText note={note} />
                </label>
              </>
            ) : (
              <NoteText note={note} />
            )}
          </li>
        )
      })}
    </ul>
  )
}
