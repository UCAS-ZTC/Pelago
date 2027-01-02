// The inside of "Add a tool": the box to paste into, what was recognized, who may use it, and the result.
import { useEffect, useId, useState } from 'react'
import { AlertTriangle, Loader2, MessageSquare, Wrench } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { unreadReasonWords } from '@/lib/company-tool/tool-reading-words'
import type { Bot } from '../../../../../../../shared/bot-types'
import type { PelagoCredentialVaultSummary } from '../../../../../../../shared/ztc-bots/pelago-credential-vault-schema'
import type { PelagoDepartmentRecord } from '../../../../../../../shared/ztc-bots/pelago-department-schema'
import { formatPelagoVaultError } from '../pelago-credential-vault-errors'
import { CompanyToolCard } from './CompanyToolCard'
import { CompanyToolResult } from './CompanyToolResult'
import { CompanyToolWho } from './CompanyToolWho'
import { finishedTool, isForSomebody, isToolComplete, type ForWhom } from './company-tool-form'
import { employeeForTools, handToEmployee } from './hand-to-employee'
import { secretsInDraft } from './pasted-tool'
import { useCompanyToolForms } from './use-company-tool-forms'
import { useCompanyToolSaving } from './use-company-tool-saving'

function whoOf(entry: PelagoCredentialVaultSummary | null): ForWhom {
  return entry?.visibility === 'departments'
    ? { who: 'departments', departmentIds: entry.authorizedDepartmentIds }
    : entry?.visibility === 'bots'
      ? { who: 'employees', employeeIds: entry.authorizedBotIds }
      : { who: 'everyone' }
}

export function AddCompanyToolForm({
  server,
  bots,
  departments,
  onBusyChange,
  onDirtyChange,
  onRequestClose,
  onClose,
  onSaved,
  onFillInMyself
}: {
  server: PelagoCredentialVaultSummary | null
  bots: readonly Bot[]
  departments: readonly PelagoDepartmentRecord[]
  onBusyChange: (busy: boolean) => void
  onDirtyChange: (dirty: boolean) => void
  onRequestClose: () => void
  onClose: () => void
  onSaved: () => void | Promise<void>
  onFillInMyself: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const id = useId()
  const fields = useCompanyToolForms(server)
  const saving = useCompanyToolSaving(onSaved)
  const [forWhom, setForWhom] = useState<ForWhom>(() => whoOf(server))
  const [isHandingOver, setIsHandingOver] = useState(false)
  const { forms, pasted, text } = fields
  const contact = employeeForTools(bots)
  const isSaved = server !== null || saving.saved.size > 0
  const busy = saving.busy || isHandingOver
  const isDirty = !saving.isShown && fields.isDirty

  useEffect(() => onBusyChange(busy), [busy, onBusyChange])
  useEffect(() => onDirtyChange(isDirty), [isDirty, onDirtyChange])

  const tools = forms.map((form, index) => finishedTool(form, forWhom, index, pasted.secrets))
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
    forms.length > 0 &&
    !isOtherServer &&
    isForSomebody(forWhom) &&
    forms.every((form, index) => isToolComplete(form, tools[index]!.draft, server !== null))
  const isUnknown = !fields.isByHand && text.trim() !== '' && forms.length === 0

  const handOver = async (): Promise<void> => {
    if (!contact || busy) {
      return
    }
    setIsHandingOver(true)
    try {
      if (await handToEmployee(contact, pasted, t)) {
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
  const handOverButton = (variant: 'default' | 'ghost') =>
    contact && !fields.isByHand && text.trim() ? (
      <Button type="button" size="sm" variant={variant} disabled={busy} onClick={() => void handOver()}>
        {isHandingOver ? (
          <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />
        ) : (
          <MessageSquare aria-hidden />
        )}
        {t('pelago.companyTool.handOver.button', 'Leave it to {{name}}', { name: contact.name })}
      </Button>
    ) : null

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
      <div className="shrink-0 border-b border-border px-6 pt-5 pr-12 pb-3">
        <DialogHeader>
          <DialogTitle>
            <span className="flex items-center gap-1.5">
              <Wrench className="size-4 text-primary" aria-hidden />
              {server
                ? t('pelago.companyTool.editServer', 'Change the server')
                : t('pelago.companyTool.add', 'Add a tool')}
            </span>
          </DialogTitle>
          <DialogDescription>
            {t(
              'pelago.companyTool.desc',
              'Hand it over once, and every employee you allow can use it without seeing the password.'
            )}
          </DialogDescription>
        </DialogHeader>
      </div>

      <div className="scrollbar-sleek min-h-0 flex-1 space-y-3 overflow-x-hidden overflow-y-auto px-6 py-4">
        {saving.isShown ? (
          <CompanyToolResult saving={saving} />
        ) : (
          <>
            {fields.isByHand || saving.saved.size > 0 ? null : (
              <div className="flex flex-col gap-1">
                <Label htmlFor={`${id}-paste`}>
                  {t('pelago.companyTool.paste.label', 'Paste what you were given, just as it is')}
                </Label>
                <Textarea
                  id={`${id}-paste`}
                  autoFocus
                  variant="code"
                  rows={6}
                  spellCheck={false}
                  autoComplete="off"
                  aria-describedby={`${id}-paste-hint`}
                  value={text}
                  onChange={(event) => fields.setText(event.target.value)}
                  placeholder={t(
                    'pelago.companyTool.paste.placeholder',
                    'ssh root@203.0.113.7 -p 22\nPassword: \u2026'
                  )}
                />
                <p id={`${id}-paste-hint`} className="text-3xs text-muted-foreground">
                  {t(
                    'pelago.companyTool.paste.hint',
                    'The login of a server, an address with its key, a curl command, or the settings of a connected tool (MCP).'
                  )}
                </p>
              </div>
            )}
            <div aria-live="polite" className="sr-only">
              {forms.length > 0 && !fields.isByHand
                ? t('pelago.companyTool.recognized', 'Recognized: {{names}}', {
                    names: forms.map(({ draft }) => draft.name).join(', ')
                  })
                : ''}
            </div>
            {isUnknown ? (
              <div
                role="status"
                className="flex flex-col items-start gap-2 rounded-lg border border-border bg-muted/30 p-3 text-xs text-foreground"
              >
                <p>
                  {pasted.why
                    ? unreadReasonWords(pasted.why, contact?.name ?? null, t)
                    : contact
                    ? t(
                        'pelago.companyTool.unknown',
                        'Pelago does not recognize this. {{name}} can look it up and set it up for you; passwords are taken out first.',
                        { name: contact.name }
                      )
                    : t(
                        'pelago.companyTool.unknownAlone',
                        'Pelago does not recognize this. You can fill in the details yourself.'
                      )}
                </p>
                {handOverButton('default')}
              </div>
            ) : null}
            {text.trim() === '' && !fields.isByHand ? (
              <div className="flex flex-wrap items-center gap-1.5 text-2xs text-muted-foreground">
                <span>{t('pelago.companyTool.byHand', 'Nothing to paste?')}</span>
                <Button type="button" size="xs" variant="outline" onClick={fields.startServer}>
                  {t('pelago.companyTool.byHandServer', 'Fill in a server')}
                </Button>
                <Button type="button" size="xs" variant="outline" onClick={onFillInMyself}>
                  {t('pelago.companyTool.byHandOther', 'Fill in something else')}
                </Button>
              </div>
            ) : null}
            {forms.length > 0 && pasted.skipped.length > 0 ? (
              <p role="status" className="text-xs text-muted-foreground">
                {t('pelago.tools.skipped', 'Not added: {{names}}.', { names: pasted.skipped.join(', ') })}{' '}
                {pasted.why ? unreadReasonWords(pasted.why, contact?.name ?? null, t) : null}
              </p>
            ) : null}
            {forms.map((form, index) => (
              <CompanyToolCard
                // Its place names it: the text above decides how many there are.
                key={`${index}:${form.draft.kind}`}
                form={form}
                hasSecret={secretsInDraft(form.draft, pasted.secrets).size > 0}
                isSaved={server !== null}
                isOpen={fields.isByHand}
                withHowToUse={forms.length === 1}
                onChange={(next) => fields.change(index, next)}
              />
            ))}
            {isOtherServer ? (
              <p role="alert" className="text-2xs text-destructive">
                {t(
                  'pelago.companyTool.secretAgain',
                  'The address or the account changed. Enter the password or key again: a saved one is never sent to another machine.'
                )}
              </p>
            ) : null}
            {forms.length > 0 ? (
              <CompanyToolWho
                value={forWhom}
                departments={departments}
                bots={bots}
                onChange={setForWhom}
              />
            ) : null}
            {saving.error ? (
              <p
                role="alert"
                className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-2xs text-destructive"
              >
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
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
          </>
        )}
      </div>

      <div className="shrink-0 border-t border-border bg-card/95 px-6 py-3">
        <DialogFooter>
          {saving.isShown ? (
            <>
              <Button type="button" variant="ghost" onClick={saving.change}>
                {t('pelago.companyTool.change', 'Change')}
              </Button>
              <Button type="button" onClick={onClose}>
                {t('pelago.companyTool.close', 'Done')}
              </Button>
            </>
          ) : (
            <>
              {isUnknown || isSaved ? null : handOverButton('ghost')}
              <Button type="button" variant="ghost" disabled={busy} onClick={onRequestClose}>
                {t('ztc.cards.cancel', 'Cancel')}
              </Button>
              <Button type="submit" disabled={!isReady || busy}>
                {saving.busy ? (
                  <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />
                ) : null}
                {saving.busy
                  ? t('pelago.companyTool.saving', 'Saving and trying\u2026')
                  : t('pelago.companyTool.save', 'Save and try once')}
              </Button>
            </>
          )}
        </DialogFooter>
      </div>
    </form>
  )
}
