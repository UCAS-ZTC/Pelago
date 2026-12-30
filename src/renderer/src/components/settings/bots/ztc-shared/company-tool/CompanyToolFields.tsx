// Single fields of a tool: only those that are missing, or all of its kind under "More settings".
import { useId } from 'react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import type { ServerDraft, WebServiceDraft } from '@/lib/company-tool/company-tool-words'

function Field({
  id,
  label,
  hint,
  children
}: {
  id: string
  label: string
  hint?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="flex min-w-0 flex-1 basis-40 flex-col gap-1">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint ? (
        <p id={`${id}-hint`} className="text-3xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  )
}

/** A text box, since a private key has many lines; what stands in it is drawn as dots. */
export function CompanyToolSecretField({
  kind,
  value,
  isSaved = false,
  onChange
}: {
  kind: 'computer' | 'web_service'
  value: string
  isSaved?: boolean
  onChange: (value: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const id = useId()
  return (
    <Field
      id={id}
      label={
        kind === 'computer'
          ? t('pelago.companyTool.secret.server', 'Password, or the whole private key')
          : t('pelago.companyTool.secret.service', 'Key of the service')
      }
      hint={
        isSaved
          ? t('pelago.companyTool.secret.saved', 'Leave it empty to keep the saved one.')
          : t('pelago.companyTool.secret.hint', 'Stored encrypted on this computer. No employee sees it.')
      }
    >
      <Textarea
        id={id}
        aria-describedby={`${id}-hint`}
        rows={1}
        variant="code"
        autoComplete="off"
        spellCheck={false}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="min-h-8 [-webkit-text-security:disc]"
      />
    </Field>
  )
}

export function ServerFields({
  draft,
  only,
  onChange
}: {
  draft: ServerDraft
  /** The account alone, where nothing else is missing. */
  only?: 'user'
  onChange: (draft: ServerDraft) => void
}): React.JSX.Element {
  const t = useTranslate()
  const id = useId()
  return (
    <div className="flex flex-wrap gap-2">
      {only ? null : (
        <>
          <Field id={`${id}-host`} label={t('pelago.companyTool.fact.address', 'Address')}>
            <Input
              id={`${id}-host`}
              density="compact"
              variant="code"
              value={draft.host}
              onChange={(event) => onChange({ ...draft, host: event.target.value.trim() })}
              placeholder="203.0.113.7"
            />
          </Field>
          <Field id={`${id}-port`} label={t('pelago.companyTool.field.port', 'Port (usually 22)')}>
            <Input
              id={`${id}-port`}
              density="compact"
              variant="code"
              inputMode="numeric"
              value={draft.port || ''}
              onChange={(event) =>
                onChange({ ...draft, port: Number(event.target.value.replace(/\D/g, '')) })
              }
            />
          </Field>
        </>
      )}
      <Field
        id={`${id}-user`}
        label={t('pelago.companyTool.fact.account', 'Account')}
        hint={
          only
            ? t('pelago.companyTool.field.accountGuess', 'It was not in the text. Most servers use root.')
            : undefined
        }
      >
        <Input
          id={`${id}-user`}
          density="compact"
          variant="code"
          aria-describedby={only ? `${id}-user-hint` : undefined}
          value={draft.user}
          onChange={(event) => onChange({ ...draft, user: event.target.value.trim() })}
        />
      </Field>
    </div>
  )
}

const DEFAULT_NAMES = { header: 'x-api-key', query: 'api_key', basic: '' } as const

export function WebServiceFields({
  draft,
  only,
  onChange
}: {
  draft: WebServiceDraft
  only?: 'keyGoes'
  onChange: (draft: WebServiceDraft) => void
}): React.JSX.Element {
  const t = useTranslate()
  const id = useId()
  const { keyGoes } = draft
  const name = keyGoes.as === 'basic' ? keyGoes.account : keyGoes.as === 'bearer' ? '' : keyGoes.name
  const setWay = (as: WebServiceDraft['keyGoes']['as'], next: string): void =>
    onChange({
      ...draft,
      keyGoes:
        as === 'bearer'
          ? { as }
          : as === 'basic'
            ? { as, account: next }
            : as === 'header' && keyGoes.as === 'header' && keyGoes.prefix
              ? { as, name: next, prefix: keyGoes.prefix }
              : { as, name: next }
    })
  return (
    <div className="flex flex-col gap-2">
      {only ? null : (
        <div className="flex flex-wrap gap-2">
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-method`}>{t('pelago.companyTool.field.method', 'Way')}</Label>
            <Select
              value={draft.method}
              onValueChange={(method) => {
                // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the four items below.
                onChange({ ...draft, method: method as WebServiceDraft['method'] })
              }}
            >
              <SelectTrigger id={`${id}-method`} size="sm" density="compact">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(['GET', 'POST', 'PUT', 'PATCH'] as const).map((method) => (
                  <SelectItem key={method} value={method}>
                    {method}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Field id={`${id}-address`} label={t('pelago.companyTool.fact.address', 'Address')}>
            <Input
              id={`${id}-address`}
              density="compact"
              variant="code"
              value={draft.address}
              onChange={(event) => onChange({ ...draft, address: event.target.value.trim() })}
              placeholder="https://"
            />
          </Field>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Field
          id={`${id}-way`}
          label={t('pelago.companyTool.field.keyGoes', 'How the service wants its key')}
          hint={
            only
              ? t(
                  'pelago.companyTool.field.keyGoesGuess',
                  'It was not in the text. If you are not sure, leave the first one and try it.'
                )
              : undefined
          }
        >
          <Select
            value={keyGoes.as}
            onValueChange={(way) => {
              // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the four items below.
              const as = way as WebServiceDraft['keyGoes']['as']
              setWay(as, as === 'bearer' ? '' : DEFAULT_NAMES[as])
            }}
          >
            <SelectTrigger id={`${id}-way`} className="w-full" size="sm" density="compact">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="bearer">
                {t('pelago.companyTool.way.bearer', 'The usual way (Authorization: Bearer)')}
              </SelectItem>
              <SelectItem value="header">
                {t('pelago.companyTool.way.header', 'Under a name of its own, such as x-api-key')}
              </SelectItem>
              <SelectItem value="query">
                {t('pelago.companyTool.way.query', 'At the end of the address')}
              </SelectItem>
              <SelectItem value="basic">
                {t('pelago.companyTool.way.basic', 'As account and password')}
              </SelectItem>
            </SelectContent>
          </Select>
        </Field>
        {keyGoes.as === 'bearer' ? null : (
          <Field
            id={`${id}-name`}
            label={
              keyGoes.as === 'basic'
                ? t('pelago.companyTool.fact.account', 'Account')
                : t('pelago.companyTool.field.keyName', 'What the service calls the key')
            }
          >
            <Input
              id={`${id}-name`}
              density="compact"
              variant="code"
              value={name}
              onChange={(event) => setWay(keyGoes.as, event.target.value.trim())}
            />
          </Field>
        )}
      </div>
    </div>
  )
}
