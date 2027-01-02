// The quiet parts of a tool's drawer: a line of label and value, why it does not work, what the last test named, and
// what was noted down about it.
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { toolProblemWords } from '@/lib/company-tool/company-tool-state-words'
import { dateWords, testedToolNames, usedAtWords } from '@/lib/company-tool/tools-row-words'
import type { PelagoCompanyToolRow } from '../../../../shared/ztc-bots/pelago-company-tool'

export function FactLine({ label, children }: { label: string; children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="grid min-h-9 grid-cols-[7rem_minmax(0,1fr)] items-center gap-x-2 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="flex min-w-0 flex-wrap items-center gap-x-4 break-all">{children}</dd>
    </div>
  )
}

/** The cause and what helps, in full. */
export function ToolTrouble({
  tool,
  children
}: {
  tool: Pick<PelagoCompanyToolRow, 'state' | 'problem' | 'kind'>
  /** The button that helps. */
  children?: React.ReactNode
}): React.JSX.Element | null {
  const t = useTranslate()
  if (tool.state !== 'fails') {
    return null
  }
  const { what, todo } = toolProblemWords(tool.problem ?? 'other', tool.kind, t)
  return (
    <div role="alert" className="flex flex-col items-start gap-1 border-l-2 border-status-warning pl-4 text-sm">
      <p>{what}</p>
      <p className="text-muted-foreground">{todo}</p>
      {children}
    </div>
  )
}

export function IncludedTools({ tool }: { tool: PelagoCompanyToolRow }): React.JSX.Element | null {
  const t = useTranslate()
  const tested = testedToolNames(tool)
  if (!tested) {
    return null
  }
  return (
    <section className="flex flex-col gap-2.5 border-t border-border/70 pt-5">
      <h3 className="flex items-baseline gap-2 text-[15px] font-semibold">
        {t('pelago.tools.included', 'Included tools')}
        <span className="text-[13px] font-normal text-muted-foreground">
          {tested.isCut
            ? t('pelago.tools.includedCut', 'The first {{count}} of the last test', { count: tested.names.length })
            : tested.names.length}
        </span>
      </h3>
      <ul className="grid grid-cols-2 gap-x-12 gap-y-2 text-sm">
        {tested.names.map((name) => (
          <li key={name} className="truncate" title={name}>
            {name}
          </li>
        ))}
      </ul>
    </section>
  )
}

export function ToolRecord({
  tool,
  readAt
}: {
  tool: PelagoCompanyToolRow
  readAt: number
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const unknown = t('pelago.tools.notRecorded', 'Not recorded')
  const lines = [
    {
      label: t('pelago.tools.registeredBy', 'Registered by'),
      value:
        tool.registered === 'unknown' ? unknown : (tool.addedBy?.name ?? t('pelago.companyTool.table.you', 'You'))
    },
    {
      label: t('pelago.tools.registeredOn', 'Registered on'),
      value: tool.addedAt === null ? unknown : dateWords(tool.addedAt, locale)
    },
    {
      label: t('pelago.tools.column.lastUse', 'Last used'),
      value: tool.lastUse
        ? `${usedAtWords(tool.lastUse.at, readAt, locale)} \u00b7 ${tool.lastUse.employee}`
        : t('pelago.companyTool.table.unused', 'Not used yet')
    },
    { label: t('pelago.tools.usesInWeek', 'Uses in 7 days'), value: String(tool.recentUses) }
  ]
  return (
    <dl className="grid grid-cols-1 gap-x-12 gap-y-3 border-t border-border/70 pt-5 text-[13px] sm:grid-cols-2">
      {lines.map(({ label, value }) => (
        <div key={label} className="grid grid-cols-[6.25rem_minmax(0,1fr)] gap-2">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="min-w-0 break-words tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  )
}
