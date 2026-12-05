import type { ComponentProps } from 'react'
import { PelagoBotPromptChips } from '@/components/bots/PelagoBotPromptChips'
import { useAppStore } from '@/store'
import { NativeChatComposerWorkspace } from './NativeChatComposerWorkspace'

export function NativeChatComposerDetails({
  draftScopeKey,
  ...props
}: ComponentProps<typeof NativeChatComposerWorkspace> & {
  draftScopeKey?: string
}): React.JSX.Element | null {
  const shown = useAppStore((state) => state.settings?.nativeChatComposerDetails === true)
  return (
    <>
      {draftScopeKey ? (
        <PelagoBotPromptChips
          draftScopeKey={draftScopeKey}
          terminalTabId={props.terminalTabId}
          worktreeId={props.structuredTransport?.worktreeId ?? null}
        />
      ) : null}
      {shown ? <NativeChatComposerWorkspace {...props} /> : null}
    </>
  )
}
