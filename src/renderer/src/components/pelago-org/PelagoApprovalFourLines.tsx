// Fixed 4-line plain-language approval sheet body and collapsed raw-command details.
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoApprovalSheetLines } from '../../../../shared/ztc-bots/pelago-approval-boundary-copy'

const DETAIL_PRE_CLASS =
  'scrollbar-sleek overflow-x-auto overflow-y-auto whitespace-pre-wrap break-words rounded-md bg-background/80 font-mono text-foreground'

function SheetLine({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 gap-2 text-xs">
      <dt className="w-24 shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 flex-1 break-words text-foreground">{children}</dd>
    </div>
  )
}

export function PelagoApprovalFourLines({
  lines,
  filledIn,
  managerNote
}: {
  lines: PelagoApprovalSheetLines
  /** What a web form holds that is about to be sent. */
  filledIn: readonly string[]
  managerNote: string | null
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <dl data-pelago-approval-four-lines="" className="flex min-w-0 flex-col gap-1">
      <SheetLine label={lines.whoLabel}>{lines.who}</SheetLine>
      <SheetLine label={lines.matterLabel}>{lines.matter}</SheetLine>
      <SheetLine label={lines.crossingLabel}>
        <span className="font-medium text-foreground">{lines.crossing}</span>
      </SheetLine>
      {filledIn.length > 0 ? (
        <SheetLine label={t('ztc.org.approvalField.filledIn', 'Filled in')}>
          <ul data-pelago-approval-filled-in="" className="flex flex-col gap-0.5">
            {filledIn.map((entry, index) => (
              <li key={index}>{entry}</li>
            ))}
          </ul>
        </SheetLine>
      ) : null}
      {lines.hasEmployeeReason ? (
        <SheetLine label={lines.reasonLabel}>
          <span className="text-foreground">{lines.reason}</span>
        </SheetLine>
      ) : null}
      {managerNote ? (
        <SheetLine label={t('ztc.org.approvalField.manager', 'Manager')}>{managerNote}</SheetLine>
      ) : null}
    </dl>
  )
}

export function PelagoApprovalCollapsedDetails({
  preview,
  cwd,
  filePath
}: {
  preview: string | null
  cwd: string | null
  filePath: string | null
}): React.JSX.Element | null {
  const t = useTranslate()
  const commandText = preview && preview !== filePath ? preview : null
  if (!commandText && !cwd && !filePath) {
    return null
  }
  return (
    <div data-pelago-approval-details="" className="flex min-w-0 flex-col gap-1.5">
      {commandText ? (
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-2xs text-muted-foreground">
            {t('ztc.org.approvalSheet.rawCommand', 'Original command')}
          </span>
          <pre className={`${DETAIL_PRE_CLASS} max-h-36 px-2 py-1 text-2xs`}>{commandText}</pre>
        </div>
      ) : null}
      {filePath ? (
        <div className="flex min-w-0 gap-2 text-2xs">
          <span className="shrink-0 text-muted-foreground">
            {t('ztc.org.approvalField.file', 'File')}
          </span>
          <span className="min-w-0 flex-1 break-all font-mono text-foreground">{filePath}</span>
        </div>
      ) : null}
      {cwd ? (
        <div className="flex min-w-0 gap-2 text-2xs">
          <span className="shrink-0 text-muted-foreground">
            {t('ztc.org.approvalField.cwd', 'Folder')}
          </span>
          <span className="min-w-0 flex-1 break-all font-mono text-foreground">{cwd}</span>
        </div>
      ) : null}
    </div>
  )
}
