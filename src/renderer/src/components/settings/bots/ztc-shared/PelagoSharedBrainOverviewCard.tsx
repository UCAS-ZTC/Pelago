// How much is stored, each line a way to it, and the folder it lies in.
import { FolderOpen } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { goToPelagoPlace } from '@/pelago-shell/pelago-page-places'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../../shared/execution-host/execution-host'
import type { ZtcSharedHubTab } from '@/store/slices/ui/ui-slice-contract-core'

export function PelagoSharedBrainOverviewCard({
  factCount,
  topicCount,
  soulChars,
  sharedSkillCount,
  folder,
  isLocalHost = false,
  onSelectTab
}: {
  factCount: number
  topicCount: number
  soulChars?: number
  sharedSkillCount: number
  folder?: string
  /** The folder lies on this computer, so it can be opened here. */
  isLocalHost?: boolean
  onSelectTab?: (tab: ZtcSharedHubTab) => void
}): React.JSX.Element {
  const t = useTranslate()

  const openFolder = async (path: string): Promise<void> => {
    const result = await window.api.shell
      .openInFileManager(path, LOCAL_EXECUTION_HOST_ID)
      .catch(() => null)
    if (!result?.ok) {
      toast.error(t('pelago.shared.rail.openFolderFailed', 'Could not open the folder.'))
    }
  }

  const items: readonly { key: string; label: string; value: string; open: () => void }[] = [
    {
      key: 'soul',
      label: t('pelago.page.companyPolicies', 'Company policies'),
      value: t('pelago.shared.rail.charsShort', '{{count}} chars', { count: soulChars ?? 0 }),
      open: () => onSelectTab?.('instructions')
    },
    {
      key: 'facts',
      label: t('pelago.shared.rail.overviewFacts', 'Memories'),
      value: String(factCount),
      open: () => onSelectTab?.('memory')
    },
    {
      key: 'topics',
      label: t('pelago.shared.rail.overviewTopics', 'Topics'),
      value: String(topicCount),
      open: () => onSelectTab?.('memory')
    },
    {
      key: 'skills',
      label: t('pelago.shared.rail.overviewSkills', 'Shared Skills'),
      value: String(sharedSkillCount),
      open: () => goToPelagoPlace('skills')
    }
  ]

  return (
    <section data-pelago-shared-brain-overview="" className="flex flex-col gap-2.5 p-4">
      <h2 className="truncate text-[13px] font-semibold text-foreground">
        {t('pelago.shared.rail.overviewTitle', 'Stored content')}
      </h2>
      <div className="flex flex-col">
        {items.map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={item.open}
            className="-mx-2 flex h-7 items-center justify-between gap-2 rounded-md px-2 text-xs text-muted-foreground outline-none transition-colors hover:bg-accent/50 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
          >
            <span className="truncate">{item.label}</span>
            <span className="shrink-0 text-foreground tabular-nums">{item.value}</span>
          </button>
        ))}
      </div>

      {folder ? (
        <div className="-ml-2">
          {isLocalHost ? (
            <Button
              type="button"
              size="xs"
              variant="ghost"
              data-pelago-shared-brain-open-folder=""
              title={folder}
              onClick={() => void openFolder(folder)}
            >
              <FolderOpen className="size-3" aria-hidden />
              <span>{t('pelago.skills.openFolder', 'Open Folder')}</span>
            </Button>
          ) : (
            <span
              title={folder}
              className="inline-flex items-center gap-1 text-3xs text-muted-foreground"
            >
              <FolderOpen className="size-3 shrink-0" aria-hidden />
              <span>{t('pelago.shared.rail.storagePath', 'Local folder')}</span>
            </span>
          )}
        </div>
      ) : null}
    </section>
  )
}
