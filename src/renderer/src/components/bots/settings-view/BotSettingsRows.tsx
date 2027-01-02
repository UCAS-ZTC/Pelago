// The settings view's inset groups and rows: a muted card of rows under a small heading, with an optional foot line.
import { createContext, useContext } from 'react'
import { ChevronRight } from 'lucide-react'
import { cn } from '@/lib/class-names'
import type { EmployeeSettingsSubpage } from './bot-settings-place'

/** True while the bot's host is unreachable: rows still open their subpage; their end controls are off. */
export const SettingsControlsOffContext = createContext(false)

/** True on the tabs of an employee's settings: rows lie on the page itself, in line with its fields and titles. */
export const SettingsFlatContext = createContext(false)

// Hairlines between rows start at the text, under an icon only when both rows have one.
const GROUP_HAIRLINES = cn(
  '[&>*+*]:relative [&>*+*]:before:pointer-events-none [&>*+*]:before:absolute [&>*+*]:before:top-0',
  "[&>*+*]:before:right-0 [&>*+*]:before:border-t [&>*+*]:before:border-border [&>*+*]:before:content-['']"
)
const INSET_GROUP =
  'overflow-hidden rounded-[10px] bg-foreground/[0.035] [&>*+*]:before:left-3 [&>[data-row-icon]+[data-row-icon]]:before:left-[38px]'
const FLAT_GROUP = '[&>*+*]:before:left-0 [&>[data-row-icon]+[data-row-icon]]:before:left-[26px]'

export function SettingsInsetGroup({
  title,
  action,
  foot,
  children,
  className
}: {
  title?: React.ReactNode
  /** At the heading's end, such as Add. */
  action?: React.ReactNode
  foot?: React.ReactNode
  children: React.ReactNode
  className?: string
}): React.JSX.Element {
  const flat = useContext(SettingsFlatContext)
  return (
    <section className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      {title || action ? (
        <div className={cn('flex min-h-5 items-center gap-1.5', flat ? null : 'px-3')}>
          <h3
            className={cn(
              'flex min-w-0 flex-1 items-center gap-1.5',
              flat
                ? 'text-[15px] leading-5 font-semibold text-foreground'
                : 'text-xs font-medium text-muted-foreground'
            )}
          >
            {title}
          </h3>
          {action}
        </div>
      ) : null}
      <div className={cn(GROUP_HAIRLINES, flat ? FLAT_GROUP : INSET_GROUP)}>{children}</div>
      {foot ? (
        <p className={cn('text-xs leading-[17px] text-muted-foreground', flat ? null : 'px-3')}>
          {foot}
        </p>
      ) : null}
    </section>
  )
}

type SettingsInsetRowProps = {
  icon?: React.ReactNode
  title: React.ReactNode
  detail?: React.ReactNode
  /** The second line wraps instead of truncating, for descriptions. */
  wrapDetail?: boolean
  /** A short muted value at the row's end, such as "Local Mac"; shown only when it fits whole. */
  value?: string | null
  /** A control at the row's end (a switch, a button). Without one, `onOpen` draws a chevron. */
  end?: React.ReactNode
  onOpen?: () => void
  /** The subpage it opens, so Back returns focus here. */
  page?: EmployeeSettingsSubpage
  /** Wraps the end control under the text when the host is narrow. */
  wrapEnd?: boolean
  muted?: boolean
  className?: string
}

const ROW =
  'flex min-h-11 w-full min-w-0 items-center gap-2.5 py-2 text-left outline-none'
const INSET_ROW = 'pr-2.5 pl-3 text-[13px]'
const FLAT_ROW = 'text-sm'

function RowText({
  icon,
  title,
  detail,
  wrapDetail,
  value,
  muted
}: Pick<
  SettingsInsetRowProps,
  'icon' | 'title' | 'detail' | 'wrapDetail' | 'value' | 'muted'
>): React.JSX.Element {
  return (
    <>
      {icon ? (
        <span
          className={cn(
            'flex w-4 shrink-0 justify-center text-muted-foreground [&_svg]:size-4',
            detail ? 'self-start pt-px' : null
          )}
        >
          {icon}
        </span>
      ) : null}
      {/* With a value, the title keeps its width up to 70% and the value gives way first. */}
      <span className={cn('min-w-0', value ? 'max-w-[70%] flex-[1_0_auto]' : 'flex-1')}>
        <span
          className={cn(
            'block truncate font-medium leading-[18px]',
            muted ? 'text-muted-foreground' : null
          )}
        >
          {title}
        </span>
        {detail ? (
          <span
            className={cn(
              'block text-xs leading-4 text-muted-foreground',
              wrapDetail ? 'break-words' : 'truncate'
            )}
          >
            {detail}
          </span>
        ) : null}
      </span>
      {value ? (
        // Whole or not at all: a value wider than its room wraps past the empty first item onto a
        // clipped second line. Screen readers still hear "Computer, Local Mac" as the row's name.
        <span className="ml-auto flex h-4 min-w-0 flex-wrap justify-end overflow-hidden text-xs leading-4 text-muted-foreground">
          <span aria-hidden className="h-4 w-0 shrink-0" />
          <span className="shrink-0 whitespace-nowrap">
            <span className="sr-only">, </span>
            {value}
          </span>
        </span>
      ) : null}
    </>
  )
}

/** One row: opens a subpage when it has `onOpen` and no `end`; otherwise holds its control. */
export function SettingsInsetRow({
  end,
  onOpen,
  page,
  wrapEnd,
  className,
  ...text
}: SettingsInsetRowProps): React.JSX.Element {
  const controlsOff = useContext(SettingsControlsOffContext)
  const flat = useContext(SettingsFlatContext)
  const row = cn(ROW, flat ? FLAT_ROW : INSET_ROW)
  if (onOpen && end === undefined) {
    return (
      <button
        type="button"
        data-settings-page={page}
        data-row-icon={text.icon ? '' : undefined}
        onClick={onOpen}
        className={cn(
          row,
          'transition-colors hover:bg-accent/60 focus-visible:bg-accent/60',
          className
        )}
      >
        <RowText {...text} />
        <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
      </button>
    )
  }
  return (
    <div
      data-row-icon={text.icon ? '' : undefined}
      className={cn(
        row,
        wrapEnd ? '@max-[300px]/settings-view:flex-wrap' : null,
        onOpen ? 'transition-colors has-[>button:hover]:bg-accent/60' : null,
        className
      )}
    >
      {onOpen ? (
        // The text opens the subpage; the control at the end acts on its own.
        <button
          type="button"
          data-settings-page={page}
          onClick={onOpen}
          className={cn(
            '-my-2 flex min-w-0 flex-1 items-center gap-2.5 self-stretch py-2 text-left outline-none focus-visible:bg-accent/60',
            flat ? null : '-ml-3 pl-3'
          )}
        >
          <RowText {...text} />
        </button>
      ) : (
        <RowText {...text} />
      )}
      {end ? (
        <fieldset
          disabled={controlsOff}
          className={cn(
            'flex shrink-0 items-center gap-1.5',
            wrapEnd
              ? '@max-[300px]/settings-view:basis-full @max-[300px]/settings-view:pl-6.5'
              : null
          )}
        >
          {end}
        </fieldset>
      ) : null}
    </div>
  )
}
