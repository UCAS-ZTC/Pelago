// "Tools": everything employees can work with, in one list, with its drawer and the one way to add more.
import { useCallback, useEffect, useRef, useState } from 'react'
import { Plus } from 'lucide-react'
import { requestPelagoOrgStandingNavigation } from '@/components/pelago-org/pelago-org-rail-navigation'
import { AddCompanyToolDialog } from '@/components/settings/bots/ztc-shared/company-tool/AddCompanyToolDialog'
import { CompanyToolSheetDialog } from '@/components/settings/bots/ztc-shared/company-tool/CompanyToolSheetDialog'
import { PelagoCredentialVaultDialog } from '@/components/settings/bots/ztc-shared/PelagoCredentialVaultDialog'
import { usePelagoUnsavedConfirm } from '@/components/settings/bots/ztc-shared/use-pelago-unsaved-confirm'
import { useSettingsHostLabel } from '@/components/settings/host-scope/use-host-setting'
import { McpEmptyHost } from '@/components/settings/mcp-servers/McpEmptyHost'
import {
  McpServerSignInDialog,
  type McpSignInServer
} from '@/components/settings/mcp-servers/McpServerSignInDialog'
import { useMcpCopyFromLocal } from '@/components/settings/mcp-servers/use-mcp-copy-from-local'
import { useStableMcpTarget } from '@/components/settings/mcp-servers/use-mcp-servers'
import { consumeToolsPageAim, useToolsPageAim } from '@/components/settings/navigation/open-tools-page'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { ownBotHost } from '@/lib/bot-hosts'
import { showPelagoPlace } from '@/pelago-shell/pelago-page-places'
import type { Bot } from '../../../../shared/bot-types'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { PelagoCredentialVaultSummary } from '../../../../shared/ztc-bots/pelago-credential-vault-schema'
import { AddToolDialog } from './AddToolDialog'
import { FoundTools } from './FoundTools'
import { KeyRecordDialog } from './KeyRecordDialog'
import type { OnlineProvider } from './online-service-rows'
import { OnlineServicesDialog } from './OnlineServicesDialog'
import { NO_SEARCH, shownRows, type ToolsRow, type ToolsSearch } from './tools-list-rows'
import { ToolDrawerCompany } from './ToolDrawerCompany'
import { ToolDrawerLogin, ToolDrawerOnline } from './ToolDrawerOther'
import { ToolsBar } from './ToolsBar'
import { ToolsNotices } from './ToolsNotices'
import { ToolsTable } from './ToolsTable'
import type { RowSteps } from './use-row-step'
import { useToolActions } from './use-tool-actions'
import { useToolsList } from './use-tools-list'
import { useIsOffline, useIsWideWindow } from './use-wide-window'

const EMPTY_BOTS: readonly Bot[] = []

type Opened = { key: string; isConnectionOpen: boolean }

export function ToolsPage({
  target: given,
  bots = EMPTY_BOTS,
  refreshSignal = 0
}: {
  target?: RuntimeClientTarget
  bots?: readonly Bot[]
  /** Counts the clicks on the refresh button of the page around it. */
  refreshSignal?: number
}): React.JSX.Element {
  const t = useTranslate()
  const confirmDiscard = usePelagoUnsavedConfirm()
  const target = useStableMcpTarget(given ?? ownBotHost().target)
  const hostName = useSettingsHostLabel(target)
  const list = useToolsList(target, bots)
  const actions = useToolActions(target, list)
  const isBeside = useIsWideWindow()
  const isOffline = useIsOffline()
  const { copyProgress, runCopyFromLocal } = useMcpCopyFromLocal(target)
  const [search, setSearch] = useState<ToolsSearch>(NO_SEARCH)
  const [opened, setOpened] = useState<Opened | null>(null)
  const [isAdding, setIsAdding] = useState(false)
  const [isKeyRecordOpen, setIsKeyRecordOpen] = useState(false)
  const [reviewing, setReviewing] = useState<string | null>(null)
  const [signingIn, setSigningIn] = useState<McpSignInServer | null>(null)
  /** A server in its short form, anything else of the vault in the long one. */
  const [editing, setEditing] = useState<PelagoCredentialVaultSummary | null>(null)
  const isDirty = useRef(false)
  const { rows, reload, isOwn, vault, servers, online } = list

  const aim = useToolsPageAim(list.hostId)
  const [connecting, setConnecting] = useState<OnlineProvider | null>(null)
  const aimed =
    aim?.toolId || aim?.online
      ? rows.find((row) =>
          row.is === 'online' ? row.service.provider === aim.online : row.is === 'tool' && row.tool.id === aim.toolId
        )
      : undefined
  const isAimReady = aim !== null && (Boolean(aimed) || (!list.isLoading && !online.isChecking))
  useEffect(() => {
    if (!aim || !isAimReady) {
      return
    }
    consumeToolsPageAim(aim)
    if (aimed) {
      setOpened({ key: aimed.key, isConnectionOpen: false })
    } else if (aim.online) {
      setConnecting(aim.online)
    } else if (aim.add) {
      setIsAdding(true)
    }
  }, [aim, aimed, isAimReady])

  const firstSignal = useRef(refreshSignal)
  useEffect(() => {
    if (refreshSignal !== firstSignal.current) {
      firstSignal.current = refreshSignal
      void reload()
    }
  }, [refreshSignal, reload])

  const selected = opened ? rows.find(({ key }) => key === opened.key) : undefined
  // A tool that is gone closes its drawer; another that gets its id later does not open it again.
  if (opened && !selected && !list.isLoading && !list.isIncomplete) {
    setOpened(null)
  }

  const noteDirty = useCallback((dirty: boolean) => {
    isDirty.current = dirty
  }, [])
  const show = async (next: Opened | null): Promise<void> => {
    if (opened && next?.key === opened.key && !next.isConnectionOpen) {
      return
    }
    if (isDirty.current && !(await confirmDiscard())) {
      return
    }
    isDirty.current = false
    setOpened(next)
  }
  const openRow = (row: ToolsRow): void => void show({ key: row.key, isConnectionOpen: false })

  const steps: RowSteps = {
    open: openRow,
    test: (row) => void actions.test(row),
    remove: (row) => void actions.remove(row),
    trust: (row) => void actions.trust(row),
    signIn: ({ tool, server }) =>
      setSigningIn({ id: tool.id, name: server?.name ?? tool.name, detail: tool.where }),
    editKey: (row) => {
      if (row.entry) {
        setEditing(row.entry)
      } else {
        void show({ key: row.key, isConnectionOpen: true })
      }
    },
    review: setReviewing
  }
  const workOf = (row: ToolsRow): string | null =>
    actions.workOf(row.key) ??
    (signingIn && row.is === 'tool' && row.tool.id === signingIn.id
      ? t('pelago.tools.state.signingIn', 'Signing in')
      : null)
  const shown = shownRows(rows, search)
  const isSure = !list.isLoading && !list.isIncomplete
  const isEmpty = isSure && rows.length === 0
  const hasNoTool = isSure && rows.every(({ is }) => is === 'login')
  const openPermissions = (): void => {
    requestPelagoOrgStandingNavigation()
    showPelagoPlace('approvals')
  }
  const drawer = { isBeside, onClose: () => void show(null) }

  return (
    <div data-tools-page="" className="flex min-w-0 flex-1 items-start gap-3">
      <div className="@container/tools mx-auto flex max-w-285 min-w-0 flex-1 flex-col gap-5 pt-3">
        <ToolsBar
          search={search}
          isOwn={isOwn}
          isSealed={vault.isSealed}
          isChecking={servers.refreshing || servers.checkingProblems || online.isChecking}
          isEmpty={isEmpty}
          onSearch={setSearch}
          onCheck={list.checkAll}
          onKeyRecord={() => setIsKeyRecordOpen(true)}
          onPermissions={openPermissions}
          onAdd={() => setIsAdding(true)}
        />
        <ToolsNotices list={list} hostName={hostName} isOffline={isOffline} />
        {copyProgress ? (
          <p role="status" className="text-[13px] text-muted-foreground">
            {t(
              'settings.mcpServers.empty.copyProgress',
              'Copying servers from {{host}} ({{done}} of {{total}})… Saved keys and sign-ins aren’t copied.',
              { host: copyProgress.fromHost, done: copyProgress.done, total: copyProgress.total }
            )}
          </p>
        ) : null}
        {isEmpty && !isOwn ? (
          <McpEmptyHost
            target={target}
            hostName={hostName}
            copying={copyProgress !== null}
            refreshing={servers.refreshing}
            onAdd={() => setIsAdding(true)}
            onRefresh={list.checkAll}
            onCopyFromLocal={runCopyFromLocal}
          />
        ) : hasNoTool && search.filter === 'all' && !search.query ? (
          <div className="flex min-h-72 flex-col items-center justify-center gap-4.5 text-[15px]">
            <p>{t('pelago.tools.empty', 'There are no tools for employees yet.')}</p>
            <Button type="button" disabled={isOwn && !vault.isSealed} onClick={() => setIsAdding(true)}>
              <Plus aria-hidden />
              {t('pelago.companyTool.add', 'Add a tool')}
            </Button>
          </div>
        ) : list.isIncomplete && rows.length === 0 ? null : (
          <ToolsTable
            rows={shown}
            isLoading={list.isLoading}
            bots={bots}
            workOf={workOf}
            steps={steps}
            selectedKey={opened?.key ?? null}
            isOffline={isOffline}
            readAt={list.readAt}
            query={search.query}
            onClear={() => setSearch(NO_SEARCH)}
            onAdd={() => setIsAdding(true)}
          />
        )}
        <FoundTools target={target} found={servers.discovered} isOwn={isOwn} />
      </div>

      {selected?.is === 'tool' ? (
        <ToolDrawerCompany
          key={`${selected.key}:${opened?.isConnectionOpen}`}
          {...drawer}
          row={selected}
          target={target}
          list={list}
          bots={bots}
          actions={actions}
          steps={steps}
          isOffline={isOffline}
          isConnectionOpen={opened?.isConnectionOpen === true}
          work={workOf(selected)}
          onDirtyChange={noteDirty}
        />
      ) : selected?.is === 'online' ? (
        <ToolDrawerOnline key={selected.key} {...drawer} row={selected} work={workOf(selected)} />
      ) : selected?.is === 'login' ? (
        <ToolDrawerLogin
          key={selected.key}
          {...drawer}
          row={selected}
          work={workOf(selected)}
          bots={bots}
          departments={list.departments}
          onEdit={() => setEditing(selected.entry)}
          onRemove={() => actions.remove(selected, true)}
        />
      ) : null}

      <AddToolDialog
        open={isAdding}
        isOwn={isOwn}
        target={target}
        hostName={hostName}
        servers={servers.list?.servers ?? []}
        online={online.services}
        initialText={search.query}
        onClose={() => setIsAdding(false)}
        onSaved={reload}
        onOpenServer={(id) => void show({ key: `${list.hostId}:tool_server:${id}`, isConnectionOpen: false })}
        onCheckOnline={online.checkCode}
      />
      {connecting ? (
        <OnlineServicesDialog
          choice={{
            kind: 'online',
            ...(connecting === 'jira' || connecting === 'linear' || connecting === 'gitea'
              ? { service: connecting }
              : {})
          }}
          showFirst={connecting}
          onClose={() => setConnecting(null)}
          onChecked={online.checkCode}
        />
      ) : null}
      {editing?.computer ? (
        <AddCompanyToolDialog
          open
          server={editing}
          onClose={() => setEditing(null)}
          onSaved={reload}
          onChoose={() => undefined}
        />
      ) : (
        <PelagoCredentialVaultDialog
          open={editing !== null}
          editing={editing}
          departments={list.departments ?? []}
          bots={bots}
          onClose={() => setEditing(null)}
          onSaved={reload}
        />
      )}
      {isKeyRecordOpen ? <KeyRecordDialog onClose={() => setIsKeyRecordOpen(false)} /> : null}
      <CompanyToolSheetDialog proposalId={reviewing} onClose={() => setReviewing(null)} onChanged={reload} />
      <McpServerSignInDialog
        target={target}
        hostName={hostName}
        server={signingIn}
        onClose={() => {
          setSigningIn(null)
          void reload()
        }}
      />
    </div>
  )
}
