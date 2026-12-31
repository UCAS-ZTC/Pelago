// A connected tool the employee wanted and that is not there: why, and the one thing that helps. After a sign-in the
// line says so and offers nothing more.
import { useState } from 'react'
import { Plug } from 'lucide-react'
import { McpServerSignInDialog, type McpSignInServer } from '@/components/settings/mcp-servers/McpServerSignInDialog'
import { mcpServerNeedsSignIn, mcpServerTitle } from '@/components/settings/mcp-servers/mcp-server-words'
import { useMcpServers, useStableMcpTarget } from '@/components/settings/mcp-servers/use-mcp-servers'
import { openMcpServersSettings } from '@/components/settings/navigation/open-mcp-servers-settings'
import { useSettingsHostLabel } from '@/components/settings/host-scope/use-host-setting'
import { Button } from '@/components/ui/button'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { ownBotHost } from '@/lib/bot-hosts'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { PelagoToolNeeds } from '../../../../shared/ztc-bots/pelago-tool-needs-row'
import { useNativeChatVisualOwner } from './media/visuals/native-chat-visual-owner'
import { NativeChatMessageTimestamp } from './messages/rows/NativeChatMessageTimestamp'

function whyWords({ need, detail }: PelagoToolNeeds, name: string, t: Translate): string {
  switch (need) {
    case 'starting':
      return t('pelago.toolNeeds.starting', '{{name}} is still starting and connects by itself.', { name })
    case 'sign_in_needed':
      return t('pelago.toolNeeds.signIn', '{{name}} needs you to sign in.', { name })
    case 'not_running':
      return t('pelago.toolNeeds.notRunning', '{{name}} is not open. Open it and it connects by itself.', { name })
    case 'secret_missing':
      return t('pelago.toolNeeds.keyMissing', '{{name}} has no key yet.', { name })
    case 'secret_refused':
      return t('pelago.toolNeeds.keyRefused', '{{name}} does not accept its key.', { name })
    case 'unreachable':
      return t('pelago.toolNeeds.unreachable', '{{name}} cannot be reached.', { name })
    case 'timed_out':
      return t('pelago.toolNeeds.timedOut', '{{name}} did not answer in time.', { name })
    case 'identity_changed':
      return t('pelago.toolNeeds.identity', 'Another server answers for {{name}} than before.', { name })
    case 'network_blocked':
      return t(
        'pelago.toolNeeds.netBlocked',
        '{{name}} is on this computer or in your private network. Turn on “Allow private / LAN network access” in its settings.',
        { name }
      )
    case 'program_missing':
      return detail
        ? t('pelago.toolNeeds.noProgramWhy', 'The program of {{name}} was not found on this computer: {{why}}', {
            name,
            why: detail
          })
        : t('pelago.toolNeeds.noProgram', 'The program of {{name}} was not found on this computer.', { name })
    case 'folder_missing':
      return t('pelago.toolNeeds.noFolder', 'The folder {{name}} starts in is missing or may not be used.', { name })
    case 'address_refused':
      return t('pelago.toolNeeds.badAddress', 'The address of {{name}} cannot be used. Enter another one.', { name })
    case 'does_not_start':
      return detail
        ? t('pelago.toolNeeds.noStartWhy', '{{name}} does not start: {{why}}', { name, why: detail })
        : t('pelago.toolNeeds.noStart', '{{name}} does not start.', { name })
    case 'other':
      return detail
        ? t('pelago.toolNeeds.otherWhy', '{{name}} does not work: {{why}}', { name, why: detail })
        : t('pelago.toolNeeds.other', '{{name}} does not work.', { name })
  }
}

/** What comes by itself, or when the owner opens a program, needs no button. */
const helpsItself = (need: PelagoToolNeeds['need']): boolean => need === 'starting' || need === 'not_running'

function Line({
  words,
  timestamp,
  action
}: {
  words: string
  timestamp: number | null
  action?: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm text-chat-foreground-faint">
      <span className="flex min-w-0 items-start gap-2">
        <Plug aria-hidden className="mt-[0.2em] size-3.5 shrink-0" />
        <span className="min-w-0 [overflow-wrap:anywhere]">{words}</span>
      </span>
      {action}
      {timestamp === null ? null : <NativeChatMessageTimestamp timestamp={timestamp} />}
    </div>
  )
}

function SignInLine({
  target: given,
  serverId,
  name,
  timestamp
}: {
  target: RuntimeClientTarget
  serverId: string
  name: string
  timestamp: number | null
}): React.JSX.Element {
  const t = useTranslate()
  const target = useStableMcpTarget(given)
  const hostName = useSettingsHostLabel(target)
  const { list } = useMcpServers(target)
  const [signingIn, setSigningIn] = useState<McpSignInServer | null>(null)
  const server = list?.servers.find((entry) => entry.id === serverId)
  if (server?.signIn && !mcpServerNeedsSignIn(server)) {
    return (
      <Line words={t('pelago.toolNeeds.signedIn', 'You are signed in to {{name}}.', { name })} timestamp={timestamp} />
    )
  }
  return (
    <>
      <Line
        words={whyWords({ serverId, name, need: 'sign_in_needed' }, name, t)}
        timestamp={timestamp}
        action={
          server ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => setSigningIn({ id: server.id, name: server.name, detail: server.detail })}
            >
              {t('pelago.toolNeeds.toSignIn', 'Sign in')}
            </Button>
          ) : null
        }
      />
      <McpServerSignInDialog
        target={target}
        hostName={hostName}
        server={signingIn}
        onClose={() => setSigningIn(null)}
      />
    </>
  )
}

export function NativeChatToolNeedsRow({
  needs,
  timestamp
}: {
  needs: PelagoToolNeeds
  timestamp: number | null
}): React.JSX.Element {
  const t = useTranslate()
  const target = useNativeChatVisualOwner()?.target ?? ownBotHost().target
  const { serverId, need } = needs
  const name = mcpServerTitle(needs.name)
  if (need === 'sign_in_needed' && serverId) {
    return <SignInLine target={target} serverId={serverId} name={name} timestamp={timestamp} />
  }
  return (
    <Line
      words={whyWords(needs, name, t)}
      timestamp={timestamp}
      action={
        helpsItself(need) ? null : (
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => openMcpServersSettings(target, serverId ?? undefined)}
          >
            {t('pelago.toolNeeds.openSettings', 'Open settings')}
          </Button>
        )
      }
    />
  )
}
