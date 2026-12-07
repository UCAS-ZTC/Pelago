import type { ComponentProps } from 'react'
import { Server } from 'lucide-react'
import { useBotForChatTab } from '@/components/bots/bot-workspace'
import { PelagoBotPromptChips } from '@/components/bots/PelagoBotPromptChips'
import { useTranslate } from '@/i18n/use-translate'
import { usePelagoCompanyDeskMounted } from '@/pelago-shell/pelago-topbar-context'
import { getTranslatedExecutionHostLabel } from '@/runtime/hosts/display/execution-host-label'
import { useAppStore } from '@/store'
import {
  LOCAL_EXECUTION_HOST_ID,
  parseExecutionHostId,
  type ExecutionHostId
} from '../../../../../../shared/execution-host/execution-host'
import { NativeChatAntigravityAuthChip } from '../../antigravity-auth/NativeChatAntigravityAuthChip'
import { useNativeChatVisualOwner } from '../../media/visuals/native-chat-visual-owner'
import { NativeChatSlackMirrorItem } from '../../slack-mirror/NativeChatSlackMirrorItem'
import { NativeChatComposerWorkspace } from './NativeChatComposerWorkspace'

const SLIM_FOOTER_TEXT =
  'min-w-0 overflow-x-clip text-ellipsis text-2xs whitespace-nowrap [text-box:trim-both_cap_alphabetic]'

export function NativeChatComposerDetails({
  draftScopeKey,
  ...props
}: ComponentProps<typeof NativeChatComposerWorkspace> & {
  draftScopeKey?: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const shown = useAppStore((state) => state.settings?.nativeChatComposerDetails === true)
  const companyDesk = usePelagoCompanyDeskMounted()
  const visualOwner = useNativeChatVisualOwner()
  const worktreeId = props.structuredTransport?.worktreeId ?? visualOwner?.worktreeId ?? null
  const pendingCreationId = props.pendingCreationId ?? props.structuredTransport?.pendingCreationId
  const transportHostId: ExecutionHostId | undefined =
    props.structuredTransport && !pendingCreationId
      ? props.structuredTransport.runtimeEnvironmentId
        ? `runtime:${props.structuredTransport.runtimeEnvironmentId}`
        : LOCAL_EXECUTION_HOST_ID
      : undefined
  const visualHostId: ExecutionHostId | undefined =
    visualOwner?.target?.kind === 'environment'
      ? `runtime:${visualOwner.target.environmentId}`
      : visualOwner?.target?.kind === 'local'
        ? LOCAL_EXECUTION_HOST_ID
        : undefined
  const tabHostId = useAppStore((state) => {
    if (!worktreeId || transportHostId || visualHostId) {
      return undefined
    }
    return state.unifiedTabsByWorktree[worktreeId]?.find(
      (entry) => entry.id === props.terminalTabId
    )?.executionHostId
  })
  const resolvedHostId = transportHostId ?? visualHostId ?? tabHostId
  const deskBot = useBotForChatTab(companyDesk ? worktreeId : null, resolvedHostId)

  const remoteHostLabel = useAppStore((state) => {
    if (!companyDesk || !deskBot || deskBot.hostId === LOCAL_EXECUTION_HOST_ID) {
      return null
    }
    const parsed = parseExecutionHostId(deskBot.hostId)
    const envName =
      parsed?.kind === 'runtime'
        ? state.runtimeEnvironments?.find((env) => env.id === parsed.environmentId)?.name.trim()
        : undefined
    return envName || getTranslatedExecutionHostLabel(deskBot.hostId, t)
  })

  if (companyDesk && deskBot && draftScopeKey) {
    return (
      <div
        data-pelago-slim-composer-footer=""
        className="@container mt-1 flex min-h-6 items-center gap-1.5 px-3 text-chat-foreground-faint"
      >
        <PelagoBotPromptChips
          mode="menu"
          draftScopeKey={draftScopeKey}
          terminalTabId={props.terminalTabId}
          worktreeId={worktreeId}
          hostId={resolvedHostId}
          bot={deskBot}
        />
        {remoteHostLabel ? (
          <span
            className="inline-flex min-w-0 max-w-36 items-center gap-1 px-1 text-chat-foreground-faint"
            title={remoteHostLabel}
          >
            <Server className="size-3 shrink-0" aria-hidden />
            <span className={SLIM_FOOTER_TEXT}>{remoteHostLabel}</span>
          </span>
        ) : null}
        <NativeChatSlackMirrorItem />
        <span className="ml-auto flex min-w-0 shrink items-center empty:hidden">
          <NativeChatAntigravityAuthChip textClassName={SLIM_FOOTER_TEXT} />
        </span>
      </div>
    )
  }

  return (
    <>
      {draftScopeKey ? (
        <PelagoBotPromptChips
          draftScopeKey={draftScopeKey}
          terminalTabId={props.terminalTabId}
          worktreeId={props.structuredTransport?.worktreeId ?? null}
          hostId={resolvedHostId}
        />
      ) : null}
      {shown ? <NativeChatComposerWorkspace {...props} /> : null}
    </>
  )
}
