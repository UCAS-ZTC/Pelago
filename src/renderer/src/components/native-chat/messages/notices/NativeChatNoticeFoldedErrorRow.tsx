import type { Translate } from '@/i18n/use-translate'
import type { AgentSessionFailureFact } from '../../../../../../shared/agent-session/failures/agent-session-failure'
import type { NativeChatTextBlock } from '../../../../../../shared/native-chat/native-chat-types'
import { foldProviderError, type FoldedProviderError } from '../diagnostics/provider-error-summary'
import { NativeChatFoldedErrorCard } from '../diagnostics/NativeChatFoldedErrorCard'
import { NativeChatSetupButton } from '../../host-access/NativeChatSetupButton'
import { NativeChatNoticeAuthRecovery } from '../../antigravity-auth/NativeChatAntigravityAuthRecovery'
import { NativeChatCompactionRow } from './NativeChatCompactionRow'
import { formatCompactionDividerLabel } from './pelago-direct-compaction-notice-i18n'
import {
  isPelagoDirectDiagnosticNotice,
  localizePelagoDirectTurnNotice
} from './pelago-direct-notice-i18n'
import { NATIVE_CHAT_NOTICE_COPY } from '../../../../../../shared/native-chat/transcript/notices/native-chat-notice'
import * as Details from '../diagnostics/NativeChatProviderDetails'

export function NativeChatCompactionDividerNotice({
  text,
  t
}: {
  text: string
  t: Translate
}): React.JSX.Element {
  const baseLabel = t(
    'components.native-chat.notices.compaction',
    NATIVE_CHAT_NOTICE_COPY.compaction
  )
  const label = formatCompactionDividerLabel(text, baseLabel, t)
  const tooltip =
    text && text !== NATIVE_CHAT_NOTICE_COPY.compaction
      ? localizePelagoDirectTurnNotice(text, t)
      : undefined
  return <NativeChatCompactionRow label={label} title={tooltip} />
}

export function NativeChatSettledPermissionNoticeRow({
  agent,
  decision,
  bodyClassName,
  block,
  t
}: {
  agent: string
  decision: 'approved' | 'denied' | 'safety-review'
  bodyClassName: string
  block: NativeChatTextBlock
  t: Translate
}): React.JSX.Element {
  const summary =
    decision === 'approved'
      ? t(
          'components.native-chat.notices.safetyReviewApproved',
          '{{agent}} approved this action. View details.',
          { agent }
        )
      : decision === 'denied'
        ? t(
            'components.native-chat.notices.permissionDenied',
            '{{agent}} denied permission. View details.',
            { agent }
          )
        : t(
            'components.native-chat.notices.safetyReview',
            '{{agent}} reported a safety review warning. View details.',
            { agent }
          )
  const payload = block.providerFrame?.payload
  return (
    <Details.NativeChatDetailsDisclosure summary={summary} bodyClassName={bodyClassName}>
      {block.text}
      {payload ? '\n\n' : ''}
      {payload?.truncated
        ? `${t('components.native-chat.notices.truncatedResponse', 'Provider response truncated (original size: {{bytes}} bytes).', { bytes: payload.byteLength })}\n`
        : ''}
      {payload?.head}
    </Details.NativeChatDetailsDisclosure>
  )
}

export type FoldedNoticeErrorView = {
  folded: FoldedProviderError
  frameText: string | undefined
  showModelRouting: boolean
}

/** Resolves whether an error notice row should render as a 1-line folded provider error card. */
export function resolveFoldedNoticeError(args: {
  tone: 'notice' | 'warning' | 'error' | null
  localizedText: string
  detail: string | undefined
  failure: AgentSessionFailureFact | null | undefined
  block: NativeChatTextBlock
  t: Translate
}): FoldedNoticeErrorView | null {
  if (args.tone !== 'error') {
    return null
  }
  const transientProviderFailure =
    args.failure?.kind === 'providerUnavailable' || args.failure?.kind === 'providerResponseFailed'
  const providerFailureKind =
    transientProviderFailure || args.failure?.kind === 'modelUnavailable'
  const directDiagnostic = isPelagoDirectDiagnosticNotice(args.block.text)
  const rawFolded = foldProviderError(args.localizedText, args.detail, args.t)
  const folded: FoldedProviderError =
    !rawFolded.suggestRetry &&
    rawFolded.category === 'generic' &&
    (transientProviderFailure || directDiagnostic)
      ? { ...rawFolded, suggestRetry: true }
      : rawFolded
  const frameText = args.block.providerFrame
    ? `${args.block.providerFrame.provider}: ${
        args.block.providerFrame.payload.truncated
          ? `${args.t('components.native-chat.notices.truncatedResponse', 'Provider response truncated (original size: {{bytes}} bytes).', { bytes: args.block.providerFrame.payload.byteLength })}\n`
          : ''
      }${args.block.providerFrame.payload.head}${args.block.providerFrame.payload.truncated ? '\n…' : ''}`
    : undefined
  if (
    folded.details === null &&
    frameText === undefined &&
    !folded.suggestModelRouting &&
    !providerFailureKind &&
    !directDiagnostic
  ) {
    return null
  }
  return {
    folded,
    frameText,
    showModelRouting: folded.suggestModelRouting || providerFailureKind
  }
}

export function NativeChatNoticeFoldedErrorRow({
  view,
  block,
  failure,
  messageId,
  agentName,
  onRetry,
  continueAction
}: {
  view: FoldedNoticeErrorView
  block: NativeChatTextBlock
  failure: AgentSessionFailureFact | null | undefined
  messageId: string | undefined
  agentName: string | undefined
  onRetry: (() => void) | undefined
  continueAction?: React.ReactNode
}): React.JSX.Element {
  return (
    <div
      data-native-chat-message-id={
        failure?.kind === 'usageLimitReached' && block.orcaStop === undefined
          ? messageId
          : undefined
      }
      className="space-y-2"
    >
      <NativeChatFoldedErrorCard
        folded={view.folded}
        extraDetails={view.frameText}
        onRetry={continueAction ? undefined : onRetry}
        primaryAction={continueAction}
        showModelRouting={view.showModelRouting}
      />
      <NativeChatSetupButton failureKind={block.failure?.kind} rowId={messageId} />
      <NativeChatNoticeAuthRecovery block={block} agentName={agentName} />
    </div>
  )
}
