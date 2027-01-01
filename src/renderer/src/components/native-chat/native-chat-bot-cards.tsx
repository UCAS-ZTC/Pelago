import { Suspense } from 'react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
// The cards a bot's chat draws in place of a status line: offers, import plans, setup cards, requests.
import type { NativeChatTextBlock } from '../../../../shared/native-chat/native-chat-types'
import {
  nativeChatBotCardOf,
  type NativeChatMessageBotCard
} from '../../../../shared/native-chat/bot-cards/native-chat-bot-card-kind'
import { readToolNeeds } from '../../../../shared/ztc-bots/pelago-tool-needs-row'
import { workflowDraftNoticeOf } from './workflow-draft-notice'
import { workflowReportOf } from './workflow-report-notice'

const NativeChatWorkflowDraftCard = lazy(() =>
  import('./NativeChatWorkflowDraftCard').then((module) => ({
    default: module.NativeChatWorkflowDraftCard
  }))
)

const NativeChatWorkflowReportCard = lazy(() =>
  import('./NativeChatWorkflowReportCard').then((module) => ({
    default: module.NativeChatWorkflowReportCard
  }))
)

const NativeChatToolNeedsRow = lazy(() =>
  import('./NativeChatToolNeedsRow').then((module) => ({
    default: module.NativeChatToolNeedsRow
  }))
)

const NativeChatBotBlockCardSurface = lazy(() =>
  import('./NativeChatBotCardSurface').then((module) => ({
    default: module.NativeChatBotBlockCardSurface
  }))
)

const NativeChatMessageBotCardSurface = lazy(() =>
  import('./NativeChatBotCardSurface').then((module) => ({
    default: module.NativeChatMessageBotCardSurface
  }))
)

/** The card for a status line that carries one, or null. */
export function nativeChatBotCard(
  block: NativeChatTextBlock,
  messageId: string,
  timestamp: number | null = null
): React.JSX.Element | null {
  const workflowDraft = workflowDraftNoticeOf(block)
  if (workflowDraft) {
    return (
      <Suspense fallback={null}>
        <NativeChatWorkflowDraftCard notice={workflowDraft} timestamp={timestamp} />
      </Suspense>
    )
  }
  const workflowReport = workflowReportOf(block)
  if (workflowReport) {
    return (
      <Suspense fallback={null}>
        <NativeChatWorkflowReportCard report={workflowReport} timestamp={timestamp} />
      </Suspense>
    )
  }
  const toolNeeds = readToolNeeds(block)
  if (toolNeeds) {
    return (
      <Suspense fallback={null}>
        <NativeChatToolNeedsRow needs={toolNeeds} timestamp={timestamp} />
      </Suspense>
    )
  }
  const card = nativeChatBotCardOf(block)
  if (!card) {
    return null
  }
  return (
    <Suspense fallback={null}>
      <NativeChatBotBlockCardSurface
        card={card}
        context={{ messageId, timestamp, fallback: block.text }}
      />
    </Suspense>
  )
}

/** The card a whole message is drawn as. */
export function nativeChatMessageBotCard(
  card: NativeChatMessageBotCard,
  timestamp: number | null
): React.JSX.Element {
  return (
    <Suspense fallback={null}>
      <NativeChatMessageBotCardSurface card={card} timestamp={timestamp} />
    </Suspense>
  )
}
