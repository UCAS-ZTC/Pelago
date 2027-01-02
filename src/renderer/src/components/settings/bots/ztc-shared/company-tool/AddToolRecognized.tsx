// What a pasted text was taken for: one line for each tool, with its fields one click away, or why it is none.
import { useState } from 'react'
import { ChevronDown, CircleCheck, Info, Lock } from 'lucide-react'
import type { OnlineProvider, OnlineService } from '@/components/tools-page/online-service-rows'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { companyToolFacts, companyToolKindWords } from '@/lib/company-tool/company-tool-words'
import { ONLINE_SERVICE_NAMES, unreadReasonWords } from '@/lib/company-tool/tool-reading-words'
import {
  PELAGO_KEPT_SECRET_REFS_IN_TEXT,
  type PelagoCompanyToolDraft
} from '../../../../../../../shared/ztc-bots/pelago-company-tool'
import type { ToolForm } from './company-tool-form'
import { CompanyToolCard } from './CompanyToolCard'
import { secretsInDraft, type PastedTool } from './pasted-tool'

/** The address without its scheme and its keys, or the command. */
function placeOf(form: ToolForm, t: ReturnType<typeof useTranslate>): string {
  const [first] = companyToolFacts(form.draft, t)
  return (first?.value ?? '')
    .replace(/^(?:[A-Z]+ )?https?:\/\//, '')
    .replace(/\?.*$/, '')
    .replace(PELAGO_KEPT_SECRET_REFS_IN_TEXT, '\u2022\u2022\u2022\u2022')
}

function asToolService(draft: PelagoCompanyToolDraft): PelagoCompanyToolDraft {
  return draft.kind === 'web_service'
    ? { kind: 'tool_server', name: draft.name, forWhom: draft.forWhom, run: { by: 'url', url: draft.address } }
    : draft
}

/** Addresses of the online services, whatever way they are used. */
const SITES: Record<OnlineProvider, RegExp> = {
  github: /(?:^|\.)github(?:copilot)?\.com\b/,
  gitlab: /(?:^|\.)gitlab\.com\b/,
  bitbucket: /(?:^|\.)bitbucket\.org\b/,
  azureDevOps: /(?:^|\.)dev\.azure\.com\b/,
  gitea: /(?:^|\.)gitea\./,
  linear: /(?:^|\.)linear\.app\b/,
  jira: /(?:^|\.)atlassian\.(?:net|com)\b/
}
const NO_SERVICES: readonly OnlineService[] = []

export function AddToolRecognized({
  forms,
  online = NO_SERVICES,
  pasted,
  leftOut,
  onLeaveOut,
  onChange
}: {
  forms: readonly ToolForm[]
  online?: readonly OnlineService[]
  pasted: PastedTool
  /** Places of the tools the owner does not want. */
  leftOut: ReadonlySet<number>
  onLeaveOut: (index: number, isLeftOut: boolean) => void
  onChange: (index: number, form: ToolForm) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [opened, setOpened] = useState<number | null>(null)
  const isSeveral = forms.length > 1
  return (
    <ul className="flex min-w-0 flex-col gap-2 text-[13px]">
      {forms.map((form, index) => {
        const { draft, missing } = form
        const hasSecret = secretsInDraft(draft, pasted.secrets).size > 0
        const isLeftOut = leftOut.has(index)
        const isOpen = !isLeftOut && (opened === index || missing.length > 0)
        const kind = companyToolKindWords(draft.kind, t)
        const connected = online.find(({ provider }) => SITES[provider].test(placeOf(form, t)))
        return (
          // Its place names it: the text above decides how many there are.
          <li key={`${index}:${draft.kind}`} className="flex min-w-0 flex-col gap-3">
            <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
              {isSeveral ? (
                <Checkbox
                  checked={!isLeftOut}
                  aria-label={draft.name}
                  onCheckedChange={(checked) => onLeaveOut(index, checked !== true)}
                />
              ) : (
                <CircleCheck className="size-4 shrink-0 text-status-success" aria-hidden />
              )}
              {isSeveral ? null : <span>{t('pelago.tools.add.recognized', 'Recognized as')}</span>}
              <strong className="font-semibold">{kind}</strong>
              <span aria-hidden>·</span>
              <strong className="min-w-0 truncate font-semibold">{draft.name}</strong>
              <span aria-hidden>·</span>
              <span className="min-w-0 truncate">{placeOf(form, t)}</span>
              {hasSecret ? (
                <span className="flex shrink-0 items-center gap-1 text-muted-foreground">
                  <Lock className="size-3.5" aria-hidden />
                  {t('pelago.tools.add.keyHidden', 'Key hidden')}
                </span>
              ) : null}
              {missing.length > 0 || isLeftOut ? null : (
                <Button
                  type="button"
                  variant="link"
                  size="inline"
                  aria-expanded={isOpen}
                  aria-label={t('pelago.tools.add.editNamed', 'Edit {{name}}', { name: draft.name })}
                  onClick={() => setOpened(isOpen ? null : index)}
                >
                  {t('pelago.tools.edit', 'Edit')}
                  <ChevronDown className={isOpen ? 'rotate-180' : undefined} aria-hidden />
                </Button>
              )}
            </div>
            {connected ? (
              <p className="text-muted-foreground">
                {t('pelago.tools.add.alreadyOnline', '{{name}} is already connected as an online service.', {
                  name: connected.name
                })}
              </p>
            ) : null}
            {isOpen ? (
              <CompanyToolCard
                form={form}
                hasSecret={hasSecret}
                withHowToUse
                onChange={(next) => onChange(index, next)}
              />
            ) : null}
            {isOpen && draft.kind === 'web_service' && missing.includes('secret') ? (
              <Button
                type="button"
                variant="link"
                size="inline"
                className="self-start"
                onClick={() => onChange(index, { ...form, draft: asToolService(draft), missing: [] })}
              >
                {t('pelago.tools.add.asToolService', 'This address is a tool service')}
              </Button>
            ) : null}
          </li>
        )
      })}
      {pasted.skipped.length > 0 ? (
        <li role="status" className="text-muted-foreground">
          {t('pelago.tools.skipped', 'Not added: {{names}}.', { names: pasted.skipped.join(', ') })}{' '}
          {pasted.why ? unreadReasonWords(pasted.why, null, t) : null}
        </li>
      ) : null}
    </ul>
  )
}

/** No tool was found in the text: why, and the one thing that helps. */
export function AddToolUnread({
  pasted,
  contactName,
  onAddress,
  onConnect
}: {
  pasted: PastedTool
  contactName: string | null
  onAddress: (address: string) => void
  onConnect: (service: keyof typeof ONLINE_SERVICE_NAMES, address: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [address, setAddress] = useState('')
  const { why, isPayment } = pasted
  const addressWords = t('pelago.tools.add.addressOfKey', 'Address of the service')
  return (
    <div className="flex min-w-0 flex-col items-start gap-2.5 text-[13px]">
      <p role="status" className="flex items-start gap-1.5">
        <Info className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0">
          {isPayment
            ? t(
                'pelago.vault.paymentBlocked',
                'Bank cards, payment PINs, and crypto seed phrases are not allowed here. Please use a dedicated password manager.'
              )
            : why
              ? unreadReasonWords(why, contactName, t)
              : contactName
                ? t(
                    'pelago.companyTool.unknown',
                    'Pelago does not recognize this. {{name}} can look it up and set it up for you; passwords are taken out first.',
                    { name: contactName }
                  )
                : t(
                    'pelago.companyTool.unknownAlone',
                    'Pelago does not recognize this. You can fill in the details yourself.'
                  )}
        </span>
      </p>
      {!isPayment && why?.is === 'needs_address' ? (
        <div className="flex w-full gap-2">
          <Input
            className="h-8.5"
            variant="code"
            aria-label={addressWords}
            placeholder="https://"
            value={address}
            onChange={(event) => setAddress(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                onAddress(address)
              }
            }}
          />
          <Button
            type="button"
            variant="outline"
            disabled={!/^https?:\/\/\S+\.\S+/i.test(address.trim())}
            onClick={() => onAddress(address)}
          >
            {t('pelago.tools.add.continue', 'Continue')}
          </Button>
        </div>
      ) : null}
      {why?.is === 'online_service' ? (
        <Button type="button" variant="outline" size="sm" onClick={() => onConnect(why.service, why.address)}>
          {t('pelago.tools.add.connect', 'Connect {{name}}', { name: ONLINE_SERVICE_NAMES[why.service] })}
        </Button>
      ) : null}
    </div>
  )
}
