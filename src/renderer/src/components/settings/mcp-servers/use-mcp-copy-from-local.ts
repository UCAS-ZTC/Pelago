// Copies the list of tools of this computer to another one: addresses and commands, never saved values.
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { botToolErrorMessage } from '@/components/bots/bot-tools-client'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useTranslate } from '@/i18n/use-translate'
import {
  addMcpServer,
  readMcpServerDetails,
  type McpServerDetails
} from '@/runtime/mcp-servers/mcp-servers-client'
import type { BotToolInput } from '../../../../../shared/bot-tools'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { showMcpServerChangeToast } from './mcp-server-change-toast'

const LOCAL: RuntimeClientTarget = { kind: 'local' }

/** The server as another host adds it: the same address or command, without its saved values. */
function withoutSecrets({ server }: McpServerDetails): BotToolInput {
  return 'url' in server
    ? { name: server.name, url: server.url, transport: 'http', headers: [] }
    : { name: server.name, command: server.command, args: server.args, env: [] }
}

export type CopyProgress = { done: number; total: number; fromHost: string }

export function useMcpCopyFromLocal(target: RuntimeClientTarget): {
  copyProgress: CopyProgress | null
  runCopyFromLocal: (localIds: readonly string[], localName: string) => void
} {
  const t = useTranslate()
  const mountedRef = useMountedRef()
  const [copyProgress, setCopyProgress] = useState<CopyProgress | null>(null)
  const copyingRef = useRef(false)
  const runCopyFromLocal = (localIds: readonly string[], localName: string): void => {
    if (copyingRef.current || localIds.length === 0) {
      return
    }
    copyingRef.current = true
    setCopyProgress({ done: 0, total: localIds.length, fromHost: localName })
    let copied = 0
    void (async () => {
      for (const id of localIds) {
        const details = await readMcpServerDetails(LOCAL, id)
        await addMcpServer(target, { config: withoutSecrets(details) })
        copied += 1
        if (mountedRef.current) {
          setCopyProgress({ done: copied, total: localIds.length, fromHost: localName })
        }
      }
      await showMcpServerChangeToast(
        target,
        t('settings.mcpServers.empty.copied', 'Copied {{count}} servers from {{host}}', {
          count: copied,
          host: localName,
          defaultValue_one: 'Copied {{count}} server from {{host}}'
        })
      )
    })()
      .catch((caught: unknown) => {
        const reason = botToolErrorMessage(caught)
        if (copied > 0) {
          toast.error(
            t(
              'settings.mcpServers.empty.copiedPartial',
              'Copied {{copied}} of {{total}} servers before an error: {{reason}}',
              { copied, total: localIds.length, reason }
            )
          )
        } else {
          toast.error(reason)
        }
      })
      .finally(() => {
        copyingRef.current = false
        if (mountedRef.current) {
          setCopyProgress(null)
        }
      })
  }
  return { copyProgress, runCopyFromLocal }
}
