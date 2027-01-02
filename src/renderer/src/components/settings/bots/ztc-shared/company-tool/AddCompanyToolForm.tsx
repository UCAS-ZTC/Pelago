// The inside of "Add a tool": the box to paste into, what was recognized, who may use it, and the result.
import { useEffect, useId, useState } from 'react'
import { AlertTriangle, Cloud, Globe, Plug, Server } from 'lucide-react'
import { toast } from 'sonner'
import type { OnlineService } from '@/components/tools-page/online-service-rows'
import { ToolScopeField } from '@/components/tools-page/ToolScopeField'
import { Button } from '@/components/ui/button'
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import type { ONLINE_SERVICE_NAMES } from '@/lib/company-tool/tool-reading-words'
import type { Bot } from '../../../../../../../shared/bot-types'
import type { PelagoCredentialVaultSummary } from '../../../../../../../shared/ztc-bots/pelago-credential-vault-schema'
import type { PelagoDepartmentRecord } from '../../../../../../../shared/ztc-bots/pelago-department-schema'
import { formatPelagoVaultError } from '../pelago-credential-vault-errors'
import { AddToolFooter } from './AddToolFooter'
import { AddToolRecognized, AddToolUnread } from './AddToolRecognized'
import { CompanyToolCard } from './CompanyToolCard'
import { CompanyToolResult } from './CompanyToolResult'
import { finishedTool, isForSomebody, isToolComplete, type ForWhom } from './company-tool-form'
import { employeeForTools, handToEmployee, tellEmployee } from './hand-to-employee'
import { useCompanyToolForms } from './use-company-tool-forms'
import { useCompanyToolSaving } from './use-company-tool-saving'

/** What the owner fills in by hand; a server is filled in right here. */
export type AddToolChoice =
  | { kind: 'web_service' }
  | { kind: 'tool_server' }
  | { kind: 'online'; service?: keyof typeof ONLINE_SERVICE_NAMES; address?: string }

function whoOf(entry: PelagoCredentialVaultSummary | null): ForWhom {
  return entry?.visibility === 'departments'
    ? { who: 'departments', departmentIds: entry.authorizedDepartmentIds }
    : entry?.visibility === 'bots'
      ? { who: 'employees', employeeIds: entry.authorizedBotIds }
      : { who: 'everyone' }
}

export function AddCompanyToolForm({
  server,
  online,
  initialText,
  bots,
  departments,
  onBusyChange,
  onDirtyChange,
  onRequestClose,
  onClose,
  onSaved,
  onChoose
}: {
  server: PelagoCredentialVaultSummary | null
  online?: readonly OnlineService[]
  initialText?: string
  bots: readonly Bot[]
  departments: readonly PelagoDepartmentRecord[] | null
  onBusyChange: (busy: boolean) => void
  onDirtyChange: (dirty: boolean) => void
  onRequestClose: () => void
  onClose: () => void
  onSaved: () => void | Promise<void>
  onChoose: (choice: AddToolChoice) => void
}): React.JSX.Element {
  const t = useTranslate()
  const id = useId()
  const fields = useCompanyToolForms(server, initialText)
  const saving = useCompanyToolSaving(onSaved)
  const [forWhom, setForWhom] = useState<ForWhom>(() => whoOf(server))
  const [leftOut, setLeftOut] = useState<ReadonlySet<number>>(new Set())
  const [isHandingOver, setIsHandingOver] = useState(false)
  const { forms, pasted, text } = fields
  const contact = employeeForTools(bots)
  const busy = saving.busy || isHandingOver
  const isDirty = !saving.isShown && fields.isDirty

  useEffect(() => onBusyChange(busy), [busy, onBusyChange])
  useEffect(() => onDirtyChange(isDirty), [isDirty, onDirtyChange])

  const tools = forms.map((form, index) =>
    leftOut.has(index) ? null : finishedTool(form, forWhom, index, pasted.secrets)
  )
  // A saved password is never sent to another machine or account.
  const saves = server?.computer
  const isOtherServer = forms.some(
    ({ draft, typedSecret }) =>
      saves !== undefined &&
      saves !== null &&
      draft.kind === 'computer' &&
      !typedSecret.trim() &&
      (draft.host !== saves.host || draft.port !== saves.port || draft.user !== saves.user)
  )
  const isReady =
    tools.some((tool) => tool !== null) &&
    !isOtherServer &&
    isForSomebody(forWhom) &&
    forms.every((form, index) => {
      const tool = tools[index]
      return !tool || isToolComplete(form, tool.draft, server !== null)
    })
  const isUnread = !fields.isByHand && text.trim() !== '' && forms.length === 0
  // By then it is saved, and its place in the text no longer decides what it is.
  const isPasteShown = !fields.isByHand && saving.saved.size === 0

  const handOver = async (): Promise<void> => {
    if (!contact || busy) {
      return
    }
    setIsHandingOver(true)
    try {
      const isOpened = await (text.trim() && !pasted.isPayment
        ? handToEmployee(contact, pasted, t)
        : tellEmployee(contact, t))
      if (isOpened) {
        onClose()
        return
      }
      toast.error(
        t('ztc.home.askChief.openChatFailed', 'Could not open {{name}}\u2019s chat right now.', {
          name: contact.name
        })
      )
    } catch (error) {
      toast.error(
        formatPelagoVaultError(
          error,
          t,
          t('pelago.companyTool.keepFailed', 'The password could not be stored safely. Nothing was sent.')
        )
      )
    }
    setIsHandingOver(false)
  }
  const choices = [
    { label: t('pelago.companyTool.kind.webService', 'Web service'), Icon: Globe, choose: () => onChoose({ kind: 'web_service' }) },
    { label: t('pelago.companyTool.kind.toolServer', 'Tool server'), Icon: Plug, choose: () => onChoose({ kind: 'tool_server' }) },
    { label: t('pelago.companyTool.kind.computer', 'Server'), Icon: Server, choose: fields.startServer },
    { label: t('pelago.tools.kind.online', 'Online service'), Icon: Cloud, choose: () => onChoose({ kind: 'online' }) }
  ]

  return (
    <form
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
      onSubmit={(event) => {
        event.preventDefault()
        if (isReady && !busy && !saving.isShown) {
          void saving.save(tools, pasted.hosts)
        }
      }}
    >
      <div className="scrollbar-sleek flex min-h-0 flex-1 flex-col gap-4 overflow-x-hidden overflow-y-auto px-7.5 pt-6.5 pb-7">
        <DialogHeader>
          <DialogTitle>
            {server
              ? t('pelago.companyTool.editServer', 'Change the server')
              : t('pelago.companyTool.add', 'Add a tool')}
          </DialogTitle>
          <DialogDescription>
            {isPasteShown
              ? t('pelago.tools.add.desc', 'An address, a key, settings or a login: Pelago recognizes them by itself.')
              : t(
                  'pelago.companyTool.desc',
                  'Hand it over once, and every employee you allow can use it without seeing the password.'
                )}
          </DialogDescription>
        </DialogHeader>
        {saving.isShown ? (
          <CompanyToolResult saving={saving} />
        ) : (
          <>
            {isPasteShown ? (
              <Textarea
                autoFocus
                rows={4}
                spellCheck={false}
                autoComplete="off"
                aria-label={t('pelago.tools.add.paste', 'Content from the provider')}
                className="min-h-24 resize-none"
                value={text}
                onChange={(event) => fields.setText(event.target.value)}
                onBlur={fields.hideSecrets}
                placeholder={t('pelago.tools.add.placeholder', 'Paste what the provider gave you')}
              />
            ) : null}
            <div aria-live="polite" className="sr-only">
              {forms.length > 0 && !fields.isByHand
                ? t('pelago.companyTool.recognized', 'Recognized: {{names}}', {
                    names: forms.map(({ draft }) => draft.name).join(', ')
                  })
                : ''}
            </div>
            {isUnread ? (
              <AddToolUnread
                pasted={pasted}
                contactName={contact?.name ?? null}
                onAddress={fields.addAddress}
                onConnect={(service, address) => onChoose({ kind: 'online', service, address })}
              />
            ) : null}
            {fields.isByHand ? (
              forms.map((form) => (
                <CompanyToolCard
                  key={form.draft.kind}
                  form={form}
                  hasSecret={false}
                  isSaved={server !== null}
                  isOpen
                  withHowToUse
                  onChange={(next) => fields.change(0, next)}
                />
              ))
            ) : (
              <AddToolRecognized
                forms={forms}
                online={online}
                pasted={pasted}
                leftOut={leftOut}
                onLeaveOut={(index, isLeftOut) =>
                  setLeftOut((now) => {
                    const next = new Set(now)
                    void (isLeftOut ? next.add(index) : next.delete(index))
                    return next
                  })
                }
                onChange={fields.change}
              />
            )}
            {isOtherServer ? (
              <p role="alert" className="text-[13px] text-destructive">
                {t(
                  'pelago.companyTool.secretAgain',
                  'The address or the account changed. Enter the password or key again: a saved one is never sent to another machine.'
                )}
              </p>
            ) : null}
            {forms.length > 0 ? (
              <div className="flex min-w-0 flex-col gap-2 text-sm">
                <span id={`${id}-scope`}>{t('pelago.tools.scope.label', 'Used by')}</span>
                <ToolScopeField
                  value={forWhom}
                  departments={departments}
                  bots={bots}
                  labelledBy={`${id}-scope`}
                  onChange={setForWhom}
                />
              </div>
            ) : null}
            {saving.error ? (
              <p role="alert" className="flex items-start gap-2 text-[13px] text-destructive">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span className="min-w-0 break-words">{saving.error}</span>
              </p>
            ) : null}
            {saving.isSameThere ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="self-start"
                disabled={busy || !isReady}
                onClick={() => void saving.save(tools, pasted.hosts, true)}
              >
                {t('pelago.companyTool.addAnyway', 'Add this one as well')}
              </Button>
            ) : null}
            {isPasteShown ? (
              <div role="group" aria-labelledby={`${id}-by-hand`} className="mt-2 flex flex-col gap-2.5">
                <span id={`${id}-by-hand`} className="text-sm">
                  {t('pelago.tools.add.byHand', 'Nothing to paste')}
                </span>
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  {choices.map(({ label, Icon, choose }) => (
                    <Button key={label} type="button" variant="outline" disabled={busy} onClick={choose}>
                      <Icon className="text-muted-foreground" aria-hidden />
                      {label}
                    </Button>
                  ))}
                </div>
              </div>
            ) : null}
          </>
        )}
      </div>

      <div className="shrink-0 border-t border-border px-7.5 py-4.5">
        <DialogFooter>
          {saving.isShown ? (
            <>
              <Button type="button" variant="outline" onClick={saving.change}>
                {t('pelago.companyTool.change', 'Change')}
              </Button>
              <Button type="button" onClick={onClose}>
                {t('pelago.companyTool.close', 'Done')}
              </Button>
            </>
          ) : (
            <AddToolFooter
              contact={fields.isByHand || saving.saved.size > 0 ? null : contact}
              isHandingOver={isHandingOver}
              isSaving={saving.busy}
              busy={busy}
              canSave={isReady}
              onHandOver={() => void handOver()}
              onCancel={onRequestClose}
            />
          )}
        </DialogFooter>
      </div>
    </form>
  )
}
