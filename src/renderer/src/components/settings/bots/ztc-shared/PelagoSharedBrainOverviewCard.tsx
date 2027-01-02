// Compact Knowledge Snapshot & local storage footer section for PelagoSharedBrainSideRail.
import { BookOpen, Brain, FolderOpen, Layers, Sparkles } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../../shared/execution-host/execution-host'
import type { ZtcSharedHubTab } from '@/store/slices/ui/ui-slice-contract-core'

export function PelagoSharedBrainOverviewCard({
  embedded = false,
  activeTab,
  factCount,
  topicCount,
  soulChars,
  sharedSkillCount,
  folder,
  isLocalHost = false,
  onSelectTab
}: {
  embedded?: boolean
  activeTab?: ZtcSharedHubTab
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

  const items: readonly {
    key: string
    id: ZtcSharedHubTab
    highlight?: boolean
    icon: React.JSX.Element
    label: string
    value: string
  }[] = [
    {
      key: 'facts',
      id: 'memory',
      highlight: true,
      icon: <Brain className="size-3 shrink-0 text-primary" aria-hidden />,
      label: t('pelago.shared.rail.overviewFacts', 'Memories'),
      value: String(factCount)
    },
    {
      key: 'topics',
      id: 'memory',
      icon: <BookOpen className="size-3 shrink-0 text-muted-foreground" aria-hidden />,
      label: t('pelago.shared.rail.overviewTopics', 'Topics'),
      value: String(topicCount)
    },
    {
      key: 'soul',
      id: 'instructions',
      highlight: true,
      icon: <Layers className="size-3 shrink-0 text-muted-foreground" aria-hidden />,
      label: t('pelago.shared.rail.overviewSoul', 'Company rules'),
      value: t('pelago.shared.rail.charsShort', '{{count}} chars', {
        count: soulChars ?? 0
      })
    },
    {
      key: 'skills',
      id: 'defaults',
      highlight: true,
      icon: <Sparkles className="size-3 shrink-0 text-muted-foreground" aria-hidden />,
      label: t('pelago.shared.rail.overviewSkills', 'Shared Skills'),
      value: String(sharedSkillCount)
    }
  ]

  return (
    <section
      data-pelago-shared-brain-overview=""
      className={cn(
        'flex flex-col gap-3',
        embedded
          ? 'mt-auto p-4'
          : 'flex-1 justify-between rounded-xl border border-border bg-card p-4 pelago-surface-card'
      )}
    >
      <div className="space-y-2">
        <h2 className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-foreground">
          <Brain className="size-3.5 shrink-0 text-primary" aria-hidden />
          <span className="truncate">
            {t('pelago.shared.rail.overviewTitle', 'What is saved here')}
          </span>
        </h2>
        <div className="flex flex-wrap items-center gap-1.5">
          {items.map((item) => {
            const isActive = Boolean(item.highlight && activeTab === item.id)
            return (
              <button
                key={item.key}
                type="button"
                disabled={!onSelectTab}
                onClick={() => onSelectTab?.(item.id)}
                className={cn(
                  'inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1.5 rounded-lg border px-2 py-1 text-3xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default motion-reduce:transition-none',
                  isActive
                    ? 'border-primary/40 bg-accent/70 text-accent-foreground'
                    : 'border-border/70 bg-muted/25 text-muted-foreground hover:border-foreground/20 hover:bg-accent/50 hover:text-foreground'
                )}
              >
                {item.icon}
                <span className="truncate">{item.label}</span>
                <span className="shrink-0 font-mono font-semibold text-foreground tabular-nums">
                  {item.value}
                </span>
              </button>
            )
          })}
        </div>
      </div>

      {folder ? (
        <div className="border-t border-border/60 pt-2.5 pr-12">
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
