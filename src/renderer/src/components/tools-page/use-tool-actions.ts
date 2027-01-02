// What can be done with a tool, wherever it is clicked: in its row, its menu or its drawer. One thing at a time for each.
import { useCallback, useRef, useState } from 'react'
import { toast } from 'sonner'
import { botToolErrorMessage } from '@/components/bots/bot-tools-client'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { tryCompanyTool } from '@/components/settings/bots/ztc-shared/company-tool/company-tool-client'
import {
  deleteCompanyTool,
  setCompanyToolNoAsk,
  trustServerAgain
} from '@/components/settings/bots/ztc-shared/company-tool/company-tool-row-actions'
import { deletePelagoVaultEntry } from '@/components/settings/bots/ztc-shared/pelago-credential-vault-client'
import { formatPelagoVaultError } from '@/components/settings/bots/ztc-shared/pelago-credential-vault-errors'
import { showMcpServerChangeToast } from '@/components/settings/mcp-servers/mcp-server-change-toast'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { toolUsersWords } from '@/lib/company-tool/company-tool-state-words'
import { usedAtWords } from '@/lib/company-tool/tools-row-words'
import { removeMcpServer, signOutMcpServer } from '@/runtime/mcp-servers/mcp-servers-client'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { CompanyToolsRow, LoginToolsRow, OnlineToolsRow, ToolsRow } from './tools-list-rows'
import type { ToolsList } from './use-tools-list'

export type ToolActions = {
  /** What is being done with the row, in words; null: nothing. */
  workOf: (key: string) => string | null
  test: (row: CompanyToolsRow | OnlineToolsRow) => Promise<void>
  trust: (row: CompanyToolsRow) => Promise<void>
  setAsks: (row: CompanyToolsRow, asks: boolean) => Promise<void>
  signOut: (row: CompanyToolsRow) => Promise<void>
  /** Asks first, unless that was done where it was clicked; true when it is gone. */
  remove: (row: CompanyToolsRow | LoginToolsRow, isAsked?: boolean) => Promise<boolean>
}

export function useToolActions(target: RuntimeClientTarget, list: ToolsList): ToolActions {
  const t = useTranslate()
  const locale = useIntlLocale()
  const confirm = useConfirmationDialog()
  const [working, setWorking] = useState<ReadonlyMap<string, string>>(new Map())
  const running = useRef(new Set<string>())
  const { reload, readAt } = list
  const { checkProblems } = list.servers
  const { test: testOnline } = list.online

  const run = useCallback(
    async (row: ToolsRow, words: string, failed: string, work: () => Promise<unknown>): Promise<boolean> => {
      if (running.current.has(row.key)) {
        return false
      }
      running.current.add(row.key)
      setWorking((now) => new Map(now).set(row.key, words))
      let isDone = true
      try {
        await work()
      } catch (error) {
        isDone = false
        toast.error(formatPelagoVaultError(error, t, failed || botToolErrorMessage(error)))
      }
      await reload().catch(() => undefined)
      running.current.delete(row.key)
      setWorking((now) => new Map([...now].filter(([key]) => key !== row.key)))
      return isDone
    },
    [reload, t]
  )

  const testing = t('pelago.tools.state.testing', 'Testing')
  const testFailed = t('pelago.companyTool.tryFailed', 'It could not be tried just now.')
  const changing = t('pelago.tools.state.changing', 'Changing')
  const changeFailed = t('pelago.companyTool.table.askToggleFailed', 'Could not update this setting.')

  const questionOf = (row: CompanyToolsRow | LoginToolsRow): string => {
    const keyGoes = t('pelago.tools.delete.key', 'Its saved key is deleted and cannot be restored.')
    if (row.is === 'login') {
      return keyGoes
    }
    const { tool, isElsewhere } = row
    return [
      isElsewhere ? '' : `${t('pelago.tools.scope.label', 'Used by')}: ${toolUsersWords(tool.forWhom, t)}.`,
      tool.lastUse
        ? t('pelago.tools.delete.used', 'Uses in 7 days: {{count}}, last by {{name}} ({{when}}).', {
            count: tool.recentUses,
            name: tool.lastUse.employee,
            when: usedAtWords(tool.lastUse.at, readAt, locale)
          })
        : '',
      tool.kind === 'tool_server'
        ? t('pelago.tools.delete.running', 'Chats that run keep it until their next start.')
        : '',
      keyGoes
    ]
      .filter(Boolean)
      .join(' ')
  }

  return {
    workOf: (key) => working.get(key) ?? null,
    test: async (row) => {
      await run(row, testing, testFailed, () =>
        row.is === 'online'
          ? testOnline(row.service)
          : row.isElsewhere
            ? checkProblems([row.tool.id]).then((check) => {
                const isKnown = check?.answered?.includes(row.tool.id) || check?.problems[row.tool.id]
                if (!isKnown) {
                  toast.warning(
                    t(
                      'settings.mcpServers.status.couldNotCheck',
                      'It could not be checked just now, so nobody knows whether it works.'
                    )
                  )
                }
              })
            : tryCompanyTool(row.tool)
      )
    },
    trust: async (row) => {
      const { entry } = row
      await run(row, testing, testFailed, async () => entry && trustServerAgain(entry))
    },
    setAsks: async (row, asks) => {
      await run(row, changing, changeFailed, () =>
        setCompanyToolNoAsk({ tool: row.tool, entry: row.entry, standing: [], allow: !asks })
      )
    },
    signOut: async (row) => {
      await run(row, changing, '', () => signOutMcpServer(target, row.tool.id))
    },
    remove: async (row, isAsked = false) => {
      const name = row.is === 'login' ? row.entry.label : row.tool.name
      const isSure = isAsked || (await confirm({
        title: t('pelago.tools.delete.title', 'Delete {{name}}?', { name }),
        description: questionOf(row),
        confirmLabel: t('pelago.tools.delete.button', 'Delete'),
        confirmVariant: 'destructive'
      }))
      if (!isSure) {
        return false
      }
      const isGone = await run(
        row,
        t('pelago.tools.state.deleting', 'Deleting'),
        t('pelago.vault.deleteFailed', 'Delete failed.'),
        () =>
          row.is === 'login'
            ? deletePelagoVaultEntry(row.entry.id)
            : row.isElsewhere
              ? removeMcpServer(target, row.tool.id)
              : deleteCompanyTool(row.tool)
      )
      if (isGone && row.is === 'tool' && row.tool.kind === 'tool_server') {
        void showMcpServerChangeToast(target, t('settings.mcpServers.toast.removed', '{{name}} removed', { name }))
      }
      return isGone
    }
  }
}
