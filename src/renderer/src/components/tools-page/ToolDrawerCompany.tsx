// The drawer of a tool the company registered: address, key, who uses it, approval, and what is known of it.
import { useEffect, useId, useState } from 'react'
import { Loader2, Lock, Play, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { canToggleCompanyToolNoAsk } from '@/components/settings/bots/ztc-shared/company-tool/company-tool-row-actions'
import { companyToolRefusal } from '@/components/settings/bots/ztc-shared/company-tool/company-tool-refusal'
import { showMcpServerChangeToast } from '@/components/settings/mcp-servers/mcp-server-change-toast'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import { toolUsersWords } from '@/lib/company-tool/company-tool-state-words'
import { approvalMeaning } from '@/lib/company-tool/tools-row-words'
import type { Bot } from '../../../../shared/bot-types'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { changedToolFacts, isToolFactsChangeValid, saveToolFacts, toolFactsOf } from './tool-facts'
import type { CompanyToolsRow } from './tools-list-rows'
import { ToolDrawerAdvanced } from './ToolDrawerAdvanced'
import { ToolDrawerFrame } from './ToolDrawerFrame'
import { FactLine, IncludedTools, ToolRecord, ToolTrouble } from './ToolDrawerParts'
import { ToolFactsFields } from './ToolFactsFields'
import { useToolsRowState } from './ToolSign'
import type { ToolActions } from './use-tool-actions'
import type { ToolsList } from './use-tools-list'
import { useRowStep, type RowSteps } from './use-row-step'

export function ToolDrawerCompany({
  row,
  target,
  list,
  bots,
  actions,
  steps,
  isBeside,
  isOffline,
  isConnectionOpen,
  work,
  onDirtyChange,
  onClose
}: {
  row: CompanyToolsRow
  target: RuntimeClientTarget
  list: ToolsList
  bots: readonly Bot[]
  actions: ToolActions
  steps: RowSteps
  isBeside: boolean
  isOffline: boolean
  /** Opened to change its address or key. */
  isConnectionOpen: boolean
  /** What is being done with it, in words. */
  work: string | null
  onDirtyChange: (isDirty: boolean) => void
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const id = useId()
  const { tool, entry, server, isElsewhere } = row
  const state = useToolsRowState(row, work, isOffline)
  const step = useRowStep(row, steps)
  const [before, setBefore] = useState(() => toolFactsOf(tool))
  const [facts, setFacts] = useState(before)
  const [isSaving, setIsSaving] = useState(false)
  const [isAdvancedOpen, setIsAdvancedOpen] = useState(isConnectionOpen)
  const [isConnectionDirty, setIsConnectionDirty] = useState(false)
  const change = changedToolFacts(before, facts)
  const isChanged = Object.keys(change).length > 0
  const isDirty = isChanged || isConnectionDirty
  useEffect(() => onDirtyChange(isDirty), [isDirty, onDirtyChange])

  // What changed elsewhere shows as long as the owner has changed nothing here.
  const latest = toolFactsOf(tool)
  if (!isChanged && !isSaving && JSON.stringify(latest) !== JSON.stringify(before)) {
    setBefore(latest)
    setFacts(latest)
  }

  const isRequest = tool.proposalId !== null
  const isReadOnly = isRequest || isElsewhere || tool.plugin !== null
  const canSwitch = !isElsewhere && !isRequest && canToggleCompanyToolNoAsk(tool, entry)
  const account = entry?.computer?.user || entry?.loginIdentifier
  const hasKey = Boolean(entry?.hasSecret || entry?.hasSecondarySecret)
  const signIn = server?.signIn

  const save = async (): Promise<void> => {
    setIsSaving(true)
    try {
      await saveToolFacts(tool, entry, change)
      setBefore({ ...facts, name: facts.name.trim(), howToUse: facts.howToUse.trim() })
      await list.reload()
      if (tool.kind === 'tool_server') {
        void showMcpServerChangeToast(
          target,
          t('settings.mcpServers.toast.saved', '{{name}} saved', { name: facts.name.trim() })
        )
      } else {
        toast.success(t('settings.mcpServers.toast.saved', '{{name}} saved', { name: facts.name.trim() }))
      }
    } catch (error) {
      toast.error(companyToolRefusal(error, t))
    }
    setIsSaving(false)
  }

  const footer = (
    <>
      {tool.plugin || isRequest ? null : (
        <Button
          type="button"
          variant="link-muted"
          size="inline"
          className="mr-auto"
          disabled={state.isBusy}
          onClick={() => steps.remove(row)}
        >
          <Trash2 aria-hidden />
          {t('pelago.tools.delete.button', 'Delete')}
        </Button>
      )}
      {isRequest && step ? (
        <Button type="button" className="ml-auto" onClick={step.run}>
          {step.label}
        </Button>
      ) : (
        <Button
          type="button"
          variant="link"
          size="inline"
          className="mr-3 ml-auto"
          disabled={state.isBusy}
          onClick={() => steps.test(row)}
        >
          {state.isBusy ? (
            <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />
          ) : (
            <Play aria-hidden />
          )}
          {t('pelago.tools.test', 'Test')}
        </Button>
      )}
      {isReadOnly ? null : (
        <>
          <Button type="button" variant="outline" size="sm" disabled={!isChanged || isSaving} onClick={() => setFacts(before)}>
            {t('ztc.cards.cancel', 'Cancel')}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={!isChanged || isSaving || !isToolFactsChangeValid(change)}
            onClick={() => void save()}
          >
            {isSaving ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : null}
            {t('pelago.tools.save', 'Save')}
          </Button>
        </>
      )}
    </>
  )

  return (
    <ToolDrawerFrame row={row} state={state} isBeside={isBeside} onClose={onClose} footer={footer}>
      <ToolTrouble tool={tool}>
        {step ? (
          <Button type="button" variant="link" size="inline" onClick={step.run}>
            {step.label}
          </Button>
        ) : null}
      </ToolTrouble>
      {row.request && step ? (
        <p className="flex items-center gap-4 text-sm">
          {t('pelago.tools.changeRequested', '{{name}} asks to change this tool.', {
            name: row.request.addedBy?.name ?? ''
          })}
          <Button type="button" variant="link" size="inline" onClick={step.run}>
            {step.label}
          </Button>
        </p>
      ) : null}
      <dl className="flex flex-col">
        <FactLine label={t('pelago.companyTool.fact.address', 'Address')}>
          <span className="min-w-0">
            {entry?.proxy?.mainCall ? `${entry.proxy.mainCall.method} ${tool.where}` : tool.where}
          </span>
          {isReadOnly || entry ? null : (
            <Button type="button" variant="link" size="inline" onClick={() => setIsAdvancedOpen(true)}>
              {t('pelago.tools.edit', 'Edit')}
            </Button>
          )}
          {entry ? (
            <Button type="button" variant="link" size="inline" onClick={() => steps.editKey(row)}>
              {t('pelago.tools.edit', 'Edit')}
            </Button>
          ) : null}
        </FactLine>
        {account ? (
          <FactLine label={t('pelago.companyTool.fact.account', 'Account')}>{account}</FactLine>
        ) : null}
        {entry ? (
          <FactLine label={t('pelago.companyTool.fact.key', 'Key')}>
            <span className="flex items-center gap-1.5">
              <Lock className="size-4 text-muted-foreground" aria-hidden />
              {hasKey
                ? t('pelago.tools.keySaved', 'Stored encrypted by the system')
                : t('pelago.tools.problem.secretMissing', 'Key missing')}
            </span>
            <Button type="button" variant="link" size="inline" onClick={() => steps.editKey(row)}>
              {hasKey ? t('pelago.tools.replace', 'Replace') : t('pelago.tools.enterKey', 'Enter key')}
            </Button>
          </FactLine>
        ) : null}
        {signIn?.state === 'signed-in' ? (
          <FactLine label={t('pelago.tools.signIn', 'Sign-in')}>
            {t('settings.mcpServers.status.signedIn', 'Signed in')}
            <Button type="button" variant="link" size="inline" onClick={() => steps.signIn(row)}>
              {t('settings.mcpServers.signInAgain', 'Sign in again')}
            </Button>
            <Button type="button" variant="link" size="inline" disabled={state.isBusy} onClick={() => void actions.signOut(row)}>
              {t('settings.mcpServers.signOut', 'Sign out')}
            </Button>
          </FactLine>
        ) : null}
      </dl>
      <div className="flex flex-col gap-5 border-t border-border/70 pt-6">
        {isElsewhere ? (
          <dl>
            <FactLine label={t('pelago.tools.scope.label', 'Used by')}>{toolUsersWords(tool.forWhom, t)}</FactLine>
          </dl>
        ) : (
        <ToolFactsFields
          value={facts}
          departments={list.departments}
          bots={bots}
          disabled={isReadOnly || isSaving}
          onChange={setFacts}
        />
        )}
        {tool.limited ? (
          <p className="text-[13px] text-muted-foreground">
            {[
              tool.limited.programs.length > 0
                ? t('pelago.tools.limits.programs', 'AI programs off: {{count}}.', {
                    count: tool.limited.programs.length
                  })
                : '',
              tool.limited.isOffInProjects ? t('pelago.tools.limits.projects', 'Off in some projects.') : '',
              tool.limited.employees.length > 0
                ? t('pelago.tools.limits.employees', 'Off for {{names}}.', { names: tool.limited.employees.join(', ') })
                : ''
            ]
              .filter(Boolean)
              .join(' ')}
          </p>
        ) : null}
        {isElsewhere || isRequest ? null : (
          <div className="flex items-start justify-between gap-4 text-sm">
            <div className="min-w-0">
              <label htmlFor={`${id}-asks`}>{t('pelago.companyTool.table.asks', 'Changes need approval')}</label>
              <p id={`${id}-asks-means`} className="mt-0.5 text-[13px] text-muted-foreground">
                {approvalMeaning(tool.kind, canSwitch, t)}
              </p>
            </div>
            {canSwitch ? (
              <Switch
                id={`${id}-asks`}
                aria-describedby={`${id}-asks-means`}
                checked={tool.asksFirst}
                disabled={state.isBusy}
                onCheckedChange={(asks) => void actions.setAsks(row, asks)}
              />
            ) : null}
          </div>
        )}
      </div>
      <IncludedTools tool={tool} />
      {isElsewhere ? null : <ToolRecord tool={tool} readAt={list.readAt} />}
      {isRequest ? null : (
        <ToolDrawerAdvanced
          row={row}
          target={target}
          list={list.servers.list}
          isOpen={isAdvancedOpen}
          onOpenChange={setIsAdvancedOpen}
          onDirtyChange={setIsConnectionDirty}
          onSaved={() => void list.reload()}
        />
      )}
    </ToolDrawerFrame>
  )
}
