// Settings › Tools' first row: whether the bot's sessions also take its host's MCP servers, with
// per-server mute switches when shared MCP is on.
import { useEffect, useState } from 'react'
import { Server } from 'lucide-react-native'
import {
  MCP_SERVERS_RUNTIME_CAPABILITY,
  normalizeMcpAgentId
} from '../../../../src/shared/mcp-servers/mcp-servers'
import { MobileSwitch } from '../../components/controls/MobileSwitch'
import { ListRow } from '../../components/list/ListGroup'
import { intlLocaleFor } from '../../i18n/ui-intl-locale'
import { useMobileTranslation, useMobileUiLocale } from '../../i18n/use-mobile-translation'
import { mcpServersListRead } from '../../mcp-servers/mcp-server-operations'
import { mcpServerTitle } from '../../mcp-servers/mcp-server-words'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { useRouteRelaysCapability } from '../../worktree/execution-hosts/workspace-server-context'
import {
  botToolSetHostMcpServerDisabled,
  botToolSetHostMcpServers,
  type PhoneHostSharedTool
} from './bot-tool-operations'

export function MobileBotHostMcpServersRow(props: {
  client: RpcClient | null
  botId: string
  agent: string
  enabled: boolean
  hostShared?: readonly PhoneHostSharedTool[]
  online: boolean
  onChanged: () => void | Promise<void>
  showToast: (message: string) => void
}) {
  const t = useMobileTranslation()
  const intlLocale = intlLocaleFor(useMobileUiLocale())
  const colors = useMobileColors()
  const relayed = useRouteRelaysCapability(MCP_SERVERS_RUNTIME_CAPABILITY)
  const { client } = props
  const canonicalAgent = normalizeMcpAgentId(props.agent)
  const [loaded, setLoaded] = useState<{
    client: RpcClient
    agent: string
    names: string[]
  } | null>(null)
  const [pending, setPending] = useState<boolean | null>(null)
  const [mutingId, setMutingId] = useState<string | null>(null)
  const fallbackNames =
    loaded && loaded.client === client && loaded.agent === canonicalAgent ? loaded.names : null
  const hasHostShared = props.hostShared !== undefined
  const loadedForCurrent = hasHostShared || fallbackNames !== null

  useEffect(() => {
    if (!relayed || !client || !props.online || loadedForCurrent) {
      return undefined
    }
    let live = true
    void mcpServersListRead
      .request(client, {})
      .then((reply) =>
        mcpServersListRead
          .interpret(reply)
          .servers.filter((server) => !server.agentsOff.includes(canonicalAgent))
          .map(mcpServerTitle)
      )
      .then((read) => {
        if (live) {
          setLoaded({ client, agent: canonicalAgent, names: read })
        }
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [relayed, client, props.online, canonicalAgent, loadedForCurrent])

  if (!relayed) {
    return null
  }
  const activeNames = hasHostShared
    ? props.hostShared!.filter((entry) => !entry.disabled).map((entry) => entry.name)
    : fallbackNames
  const label = t('bots.tools.hostMcpServers', 'Your MCP servers')
  const set = (enabled: boolean) => {
    if (!client) {
      return
    }
    setPending(enabled)
    void botToolSetHostMcpServers
      .request(client, { botId: props.botId, enabled }, { failWhenDisconnected: true })
      .then((reply) => botToolSetHostMcpServers.interpret(reply))
      .then(() => props.onChanged())
      .catch((caught: unknown) =>
        props.showToast(caught instanceof Error ? caught.message : String(caught))
      )
      .finally(() => setPending(null))
  }
  const setServerEnabled = (serverId: string, enabled: boolean) => {
    if (!client) {
      return
    }
    setMutingId(serverId)
    void botToolSetHostMcpServerDisabled
      .request(
        client,
        { botId: props.botId, serverId, disabled: !enabled },
        { failWhenDisconnected: true }
      )
      .then((reply) => botToolSetHostMcpServerDisabled.interpret(reply))
      .then(() => props.onChanged())
      .catch((caught: unknown) =>
        props.showToast(caught instanceof Error ? caught.message : String(caught))
      )
      .finally(() => setMutingId(null))
  }

  return (
    <>
      <ListRow
        title={label}
        subtitle={
          activeNames === null
            ? undefined
            : activeNames.length === 0
              ? t('bots.tools.none', 'None')
              : new Intl.ListFormat(intlLocale, { type: 'unit', style: 'short' }).format(
                  activeNames
                )
        }
        subtitleLines={1}
        leading={<Server size={17} color={colors.textMuted} />}
        accessory={
          <MobileSwitch
            value={pending ?? props.enabled}
            disabled={!props.online || pending !== null}
            accessibilityLabel={label}
            onValueChange={set}
          />
        }
      />
      {(pending ?? props.enabled) && props.hostShared && props.hostShared.length > 0
        ? props.hostShared.map((server) => (
            <ListRow
              key={`host-shared:${server.id}`}
              title={server.name}
              subtitle={server.detail}
              subtitleLines={1}
              accessory={
                <MobileSwitch
                  value={!server.disabled}
                  disabled={!props.online || pending !== null || mutingId === server.id}
                  accessibilityLabel={server.name}
                  onValueChange={(next) => setServerEnabled(server.id, next)}
                />
              }
            />
          ))
        : null}
    </>
  )
}
