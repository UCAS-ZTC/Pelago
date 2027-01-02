// The small signs of a tool: what kind it is, and a dot with one noun for its state.
import {
  Cloud,
  GitPullRequestArrow,
  Github,
  Gitlab,
  Globe,
  KeyRound,
  Plug,
  Server,
  type LucideIcon
} from 'lucide-react'
import { JiraIcon } from '@/components/icons/JiraIcon'
import { LinearIcon } from '@/components/icons/LinearIcon'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { companyToolKindWords } from '@/lib/company-tool/company-tool-words'
import { toolStateNoun, toolTone, type ToolTone } from '@/lib/company-tool/tools-row-words'
import type { OnlineProvider } from './online-service-rows'
import type { ToolsRow } from './tools-list-rows'

const PROVIDER_ICONS: Record<OnlineProvider, React.ComponentType<{ className?: string }>> = {
  github: Github,
  gitlab: Gitlab,
  bitbucket: GitPullRequestArrow,
  azureDevOps: GitPullRequestArrow,
  gitea: GitPullRequestArrow,
  linear: LinearIcon,
  jira: JiraIcon
}
const KIND_ICONS: Record<'computer' | 'web_service' | 'tool_server', LucideIcon> = {
  computer: Server,
  web_service: Globe,
  tool_server: Plug
}

export function ToolIcon({ row, className }: { row: ToolsRow; className?: string }): React.JSX.Element {
  const Icon =
    row.is === 'tool'
      ? KIND_ICONS[row.tool.kind]
      : row.is === 'online'
        ? (PROVIDER_ICONS[row.service.provider] ?? Cloud)
        : KeyRound
  return <Icon className={cn('size-4.5 shrink-0', className)} aria-hidden />
}

export function useToolKindWords(): (row: ToolsRow) => string {
  const t = useTranslate()
  return (row) => {
    if (row.is === 'online') {
      return t('pelago.tools.kind.online', 'Online service')
    }
    if (row.is === 'login') {
      return t('pelago.tools.kind.login', 'Stored login')
    }
    return row.tool.plugin
      ? t('pelago.tools.fromPlugin', 'From the plugin {{name}}', { name: row.tool.plugin.name })
      : companyToolKindWords(row.tool.kind, t)
  }
}

const DOTS: Record<ToolTone, string> = {
  good: 'bg-status-success',
  waiting: 'bg-status-warning',
  bad: 'bg-destructive',
  idle: 'bg-muted-foreground/50'
}

export type ToolsRowState = { tone: ToolTone; words: string; isBusy: boolean }

/** `isOffline`: without internet nobody can say that a tool is broken. */
export function useToolsRowState(row: ToolsRow, work: string | null, isOffline: boolean): ToolsRowState {
  const t = useTranslate()
  if (work) {
    return { tone: 'idle', words: work, isBusy: true }
  }
  switch (row.is) {
    case 'login':
      return { tone: 'idle', words: t('pelago.tools.state.stored', 'Stored'), isBusy: false }
    case 'online': {
      const { state } = row.service
      return {
        tone: state === 'fails' ? 'bad' : 'good',
        words:
          state === 'connected'
            ? t('pelago.tools.state.connected', 'Connected')
            : state === 'configured'
              ? t('pelago.tools.state.configured', 'Key stored')
              : t('pelago.tools.state.failed', 'Connection failed'),
        isBusy: false
      }
    }
    case 'tool': {
      const { tool } = row
      const isUnclear = isOffline && (tool.problem === 'unreachable' || tool.problem === 'timed_out')
      return {
        tone: isUnclear ? 'idle' : toolTone(tool),
        words: toolStateNoun(tool, t),
        isBusy: tool.state === 'trying' || tool.state === 'starting'
      }
    }
  }
}

export function ToolDot({ state }: { state: ToolsRowState }): React.JSX.Element {
  return (
    <span role="status" data-tool-tone={state.tone} className="flex min-w-0 items-center gap-2">
      {state.isBusy ? (
        <span className="flex text-muted-foreground">
          <LoadingSpinner className="size-3" />
        </span>
      ) : (
        <span className={cn('size-1.75 shrink-0 rounded-full', DOTS[state.tone])} aria-hidden />
      )}
      <span className="truncate">{state.words}</span>
    </span>
  )
}
