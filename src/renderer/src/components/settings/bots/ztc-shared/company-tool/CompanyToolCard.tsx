// One tool as it was understood: what it is, its name, where it stands, and a field for each thing that is missing.
import { useId, useState } from 'react'
import { ChevronDown, ChevronRight, Globe, Lock, Plug, Server } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { companyToolFacts, companyToolKindWords } from '@/lib/company-tool/company-tool-words'
import {
  PELAGO_KEPT_SECRET_REFS_IN_TEXT,
  type PelagoCompanyToolKind
} from '../../../../../../../shared/ztc-bots/pelago-company-tool'
import { codesIn, withOtherKey } from '../../../../../../../shared/ztc-bots/pelago-tool-reading-address'
import type { ToolForm } from './company-tool-form'
import { CompanyToolSecretField, ServerFields, WebServiceFields } from './CompanyToolFields'

export function CompanyToolIcon({ kind }: { kind: PelagoCompanyToolKind }): React.JSX.Element {
  const Icon = kind === 'computer' ? Server : kind === 'web_service' ? Globe : Plug
  return <Icon className="size-3.5 text-primary" aria-hidden />
}

/** Which of the keys in the text belongs to this address; their values stay out of sight. */
function KeyChoice({
  form,
  onChange
}: {
  form: ToolForm
  onChange: (form: ToolForm) => void
}): React.JSX.Element {
  const t = useTranslate()
  const name = useId()
  const chosen = codesIn(JSON.stringify(form.draft))[0]
  return (
    <fieldset className="flex min-w-0 flex-col gap-1.5 text-xs">
      <legend className="mb-1">{t('pelago.tools.whichKey', 'Key for this address')}</legend>
      {form.keys?.map(({ ref, label }, index) => (
        <label key={ref} className="flex min-w-0 items-center gap-2">
          <input
            type="radio"
            name={name}
            className="accent-primary"
            checked={chosen === ref}
            onChange={() => onChange({ ...form, draft: withOtherKey(form.draft, ref) })}
          />
          <span className="truncate">
            {label || t('pelago.tools.keyNumber', 'Key {{number}}', { number: index + 1 })}
          </span>
        </label>
      ))}
    </fieldset>
  )
}

export function CompanyToolCard({
  form,
  hasSecret,
  isSaved = false,
  isOpen = false,
  withHowToUse,
  onChange
}: {
  form: ToolForm
  /** A password or key was found in the text. */
  hasSecret: boolean
  isSaved?: boolean
  /** Every field in view from the start. */
  isOpen?: boolean
  withHowToUse: boolean
  onChange: (form: ToolForm) => void
}): React.JSX.Element {
  const t = useTranslate()
  const id = useId()
  const [isMoreOpen, setIsMoreOpen] = useState(isOpen)
  const { draft, missing, typedSecret } = form
  const isServer = draft.kind === 'computer'
  const howToUse = isServer
    ? t(
        'pelago.companyTool.suggest.server',
        'A server for our work: run programs, build, test and host things here. Keep each task in a folder of its own and clean up afterwards.'
      )
    : draft.kind === 'web_service'
      ? t('pelago.companyTool.suggest.service', 'What the service is for, what to send and what comes back.')
      : t('pelago.companyTool.suggest.tool', 'What these tools are for and when to use them.')
  const facts = companyToolFacts(draft, t)
  return (
    <div
      role="group"
      aria-label={draft.name}
      data-company-tool-kind={draft.kind}
      className="flex min-w-0 flex-col gap-2.5 rounded-lg border border-border bg-card p-3"
    >
      <p className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
        <CompanyToolIcon kind={draft.kind} />
        {companyToolKindWords(draft.kind, t)}
      </p>
      <div className="flex flex-col gap-1">
        <Label htmlFor={`${id}-name`}>{t('pelago.companyTool.field.name', 'Name')}</Label>
        <Input
          id={`${id}-name`}
          density="compact"
          maxLength={80}
          value={draft.name}
          onChange={(event) => onChange({ ...form, draft: { ...draft, name: event.target.value } })}
        />
      </div>
      {isMoreOpen && draft.kind !== 'tool_server' ? null : (
        <dl className="flex min-w-0 flex-col gap-1 text-xs">
          {facts.map(({ label, value, isCode }) => (
            <div key={label} className="flex min-w-0 gap-2">
              <dt className="w-20 shrink-0 text-muted-foreground">{label}</dt>
              <dd className={isCode ? 'min-w-0 break-all font-mono text-2xs' : 'min-w-0 break-words'}>
                {value.replace(PELAGO_KEPT_SECRET_REFS_IN_TEXT, '\u2022\u2022\u2022\u2022')}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {hasSecret && !typedSecret ? (
        <p className="flex items-start gap-1.5 text-2xs text-muted-foreground">
          <Lock className="mt-0.5 size-3 shrink-0" aria-hidden />
          {t(
            'pelago.companyTool.secretFound',
            'The password or key was recognized. It is stored encrypted on this computer, and no employee sees it.'
          )}
        </p>
      ) : null}
      {form.keys && missing.includes('whichKey') ? <KeyChoice form={form} onChange={onChange} /> : null}
      {isServer && (isMoreOpen || missing.includes('user')) ? (
        <ServerFields
          draft={draft}
          only={isMoreOpen ? undefined : 'user'}
          onChange={(next) => onChange({ ...form, draft: next })}
        />
      ) : null}
      {draft.kind === 'web_service' && (isMoreOpen || missing.includes('keyGoes')) ? (
        <WebServiceFields
          draft={draft}
          only={isMoreOpen ? undefined : 'keyGoes'}
          onChange={(next) => onChange({ ...form, draft: next })}
        />
      ) : null}
      {draft.kind !== 'tool_server' && (isMoreOpen || missing.includes('secret')) ? (
        <CompanyToolSecretField
          kind={draft.kind}
          value={typedSecret}
          isSaved={isSaved}
          onChange={(value) => onChange({ ...form, typedSecret: value })}
        />
      ) : null}
      {draft.kind === 'tool_server' || isOpen ? null : (
        <div>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            aria-expanded={isMoreOpen}
            onClick={() => setIsMoreOpen((open) => !open)}
          >
            {isMoreOpen ? <ChevronDown aria-hidden /> : <ChevronRight aria-hidden />}
            {t('pelago.vault.moreSettings', 'More settings')}
          </Button>
        </div>
      )}
      {draft.kind === 'tool_server' ? null : (
        <div className="flex items-start justify-between gap-3 border-t border-border/60 pt-2.5">
          <div className="min-w-0">
            <Label htmlFor={`${id}-free`}>
              {isServer
                ? t('pelago.companyTool.free.server', 'This machine is only for employees: do not ask me')
                : t('pelago.companyTool.free.service', 'Do not ask me before calling this address')}
            </Label>
            <p id={`${id}-free-hint`} className="mt-0.5 text-3xs text-muted-foreground">
              {isServer
                ? t(
                    'pelago.companyTool.free.serverHint',
                    'Off: looking around is free, and you are asked once before something is changed.'
                  )
                : t(
                    'pelago.companyTool.free.serviceHint',
                    'Off: you are asked before something is sent, and can then allow it for good.'
                  )}
            </p>
          </div>
          <Switch
            id={`${id}-free`}
            aria-describedby={`${id}-free-hint`}
            checked={draft.kind === 'computer' ? draft.use === 'free' : draft.withoutAsking}
            onCheckedChange={(isFree) =>
              onChange({
                ...form,
                draft:
                  draft.kind === 'computer'
                    ? { ...draft, use: isFree ? 'free' : 'ask' }
                    : { ...draft, withoutAsking: isFree }
              })
            }
          />
        </div>
      )}
      {withHowToUse ? (
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor={`${id}-how`}>
              {t('pelago.companyTool.field.howToUse', 'How to use it (optional, employees read this)')}
            </Label>
            {isServer && !draft.howToUse ? (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() => onChange({ ...form, draft: { ...draft, howToUse } })}
              >
                {t('pelago.companyTool.suggest.take', 'Use the suggestion')}
              </Button>
            ) : null}
          </div>
          <Textarea
            id={`${id}-how`}
            rows={2}
            maxLength={1_000}
            value={draft.howToUse ?? ''}
            onChange={(event) =>
              onChange({ ...form, draft: { ...draft, howToUse: event.target.value } })
            }
            placeholder={howToUse}
          />
        </div>
      ) : null}
    </div>
  )
}
