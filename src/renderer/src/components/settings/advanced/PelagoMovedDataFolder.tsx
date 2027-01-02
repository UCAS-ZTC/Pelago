// Settings, Storage: the two folders of a company that has moved, and the report of the move.
import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { formatBytes } from '../../../../../shared/text/format-bytes'
import type {
  PelagoDataMoveRemarks,
  PelagoDataMoveSummary
} from '../../../../../shared/ztc-bots/pelago-data-move-contract'

/** More names than this are not read by anybody; the full list lies in the data folder. */
const NAMES_SHOWN = 20

const remarkTitle = (t: Translate, remark: keyof PelagoDataMoveRemarks): string =>
  ({
    damagedDatabases: () =>
      t('pelago.dataFolder.damagedDatabases', 'Damaged before the move, copied as they were'),
    unknownTables: () =>
      t('pelago.dataFolder.unknownTables', 'Copied without changing the paths inside'),
    notCopied: () => t('pelago.dataFolder.notCopied', 'Could not be copied'),
    linksNotMade: () => t('pelago.dataFolder.linksNotMade', 'Links that could not be made'),
    separatedFiles: () =>
      t(
        'pelago.dataFolder.separatedFiles',
        'Files that were shared with another folder and are separate now'
      ),
    namesOldFolder: () =>
      t('pelago.dataFolder.namesOldFolder', 'Files of employees that still name the old folder'),
    longPaths: () => t('pelago.dataFolder.longPaths', 'Paths too long for some programs'),
    notText: () => t('pelago.dataFolder.notText', 'Settings files that could not be read as text')
  })[remark]()

const REMARKS: readonly (keyof PelagoDataMoveRemarks)[] = [
  'damagedDatabases',
  'notCopied',
  'linksNotMade',
  'namesOldFolder',
  'separatedFiles',
  'longPaths',
  'unknownTables',
  'notText'
]

export function PelagoMovedDataFolder({
  summary,
  hasBackup
}: {
  summary: PelagoDataMoveSummary
  hasBackup: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const [isOpen, setIsOpen] = useState(false)
  return (
    <div className="space-y-3">
      <div className="space-y-0.5">
        <h3 className="text-sm font-medium">{t('pelago.dataFolder.title', 'Data folder')}</h3>
        <p className="text-xs leading-relaxed text-pretty text-muted-foreground">
          {t(
            'pelago.dataFolder.moved',
            'Moved on {{date}}: {{employees}} employees and groups, {{chats}} chats, {{size}}.',
            {
              date: new Date(summary.movedAt).toLocaleDateString(),
              employees: summary.employees,
              chats: summary.chats,
              size: formatBytes(summary.bytes)
            }
          )}
        </p>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-xs">
        {[
          { label: t('pelago.dataFolder.newFolder', 'In use'), folders: summary.newFolders },
          ...(hasBackup
            ? [{ label: t('pelago.dataFolder.oldFolder', 'Backup'), folders: summary.oldFolders }]
            : [])
        ].map(({ label, folders }) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="min-w-0 space-y-0.5 font-mono">
              {folders.map((folder) => (
                <div key={folder} className="truncate" title={folder}>
                  {folder}
                </div>
              ))}
            </dd>
          </div>
        ))}
      </dl>
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => setIsOpen((open) => !open)}
        className="inline-flex items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
      >
        <ChevronDown
          aria-hidden
          className={cn(
            'size-3.5 transition-transform motion-reduce:transition-none',
            isOpen && 'rotate-180'
          )}
        />
        {t('pelago.dataFolder.details', 'Report')}
      </button>
      {isOpen ? <MoveReport summary={summary} t={t} /> : null}
    </div>
  )
}

function MoveReport({
  summary,
  t
}: {
  summary: PelagoDataMoveSummary
  t: Translate
}): React.JSX.Element {
  const lists = [
    ...REMARKS.map((remark) => ({ title: remarkTitle(t, remark), names: summary.remarks[remark] })),
    {
      title: t('pelago.dataFolder.leftOut', 'Not taken along, comes back by itself'),
      names: summary.leftOut.map(({ path, size }) => `${path} (${formatBytes(size)})`)
    }
  ].filter(({ names }) => names.length > 0)
  return (
    <div className="space-y-3 text-xs">
      {summary.unopenedToolKeys > 0 ? (
        <p>
          {t(
            'pelago.dataFolder.toolKeys',
            'Saved tool sign-ins that could not be opened before the move either: {{count}}',
            { count: summary.unopenedToolKeys }
          )}
        </p>
      ) : null}
      {summary.cutTranscripts > 0 ? (
        <p>
          {t(
            'pelago.dataFolder.cutTranscripts',
            'Claude chats that begin anew because of long folder names: {{count}}',
            { count: summary.cutTranscripts }
          )}
        </p>
      ) : null}
      {lists.map(({ title, names }) => (
        <div key={title} className="space-y-1">
          <p className="text-muted-foreground">{title}</p>
          <ul className="space-y-0.5 font-mono">
            {names.slice(0, NAMES_SHOWN).map((name) => (
              <li key={name} className="truncate" title={name}>
                {name}
              </li>
            ))}
            {names.length > NAMES_SHOWN ? <li>+{names.length - NAMES_SHOWN}</li> : null}
          </ul>
        </div>
      ))}
    </div>
  )
}
