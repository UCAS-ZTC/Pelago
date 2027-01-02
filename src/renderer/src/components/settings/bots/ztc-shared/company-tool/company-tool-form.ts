// The draft of one tool while the owner looks at it: what was read, what they changed, and the secret they typed.
import {
  PelagoCompanyToolDraftSchema,
  type PelagoCompanyToolDraft
} from '../../../../../../../shared/ztc-bots/pelago-company-tool'
import type { FoundSecret } from '@/lib/kept-secrets/kept-secret-mark'
import type { PelagoReadTool } from '../../../../../../../shared/ztc-bots/pelago-tool-reading'
import { localCode, type LocalSecrets } from './pasted-tool'

export type ToolForm = {
  draft: PelagoCompanyToolDraft
  missing: PelagoReadTool['missing']
  /** The keys that stood in the text, when it is not clear which of them belongs here. */
  keys?: PelagoReadTool['keys']
  /** Typed into the one field for it; replaces the secret that was read. */
  typedSecret: string
}

export type ForWhom = PelagoCompanyToolDraft['forWhom']

const PRIVATE_KEY = new RegExp(`-----BEGIN [A-Z0-9 ]*PRIVATE ${'KEY'}-----|^PuTTY-User-Key-File`)

function typedAs(kind: PelagoCompanyToolDraft['kind'], value: string): FoundSecret {
  return PRIVATE_KEY.test(value)
    ? { kind: 'private_key', value: `${value.trim()}\n` }
    : { kind: kind === 'computer' ? 'password' : 'key', value: value.trim() }
}

/** The draft to save and every secret it names. */
export function finishedTool(
  form: ToolForm,
  forWhom: ForWhom,
  index: number,
  read: LocalSecrets
): { draft: PelagoCompanyToolDraft; secrets: LocalSecrets } {
  const howToUse = form.draft.howToUse?.trim()
  const draft: PelagoCompanyToolDraft = {
    ...form.draft,
    name: form.draft.name.trim(),
    forWhom,
    // On a saved tool nothing said keeps the old text, an empty one takes it away.
    howToUse: howToUse || (form.draft.id ? '' : undefined)
  }
  if (!form.typedSecret.trim() || draft.kind === 'tool_server') {
    return { draft, secrets: read }
  }
  const typed = typedAs(draft.kind, form.typedSecret)
  const code = localCode(9, index)
  const secrets = new Map([...read, [code, typed]])
  return draft.kind === 'computer'
    ? {
        draft: { ...draft, secretRef: code, signIn: typed.kind === 'private_key' ? 'key' : 'password' },
        secrets
      }
    : { draft: { ...draft, secretRef: code }, secrets }
}

export function isForSomebody(forWhom: ForWhom): boolean {
  return forWhom.who === 'departments'
    ? forWhom.departmentIds.length > 0
    : forWhom.who === 'employees'
      ? forWhom.employeeIds.length > 0
      : true
}

/** `isSaved`: a saved tool keeps its secret when none is given. */
export function isToolComplete(
  form: ToolForm,
  draft: PelagoCompanyToolDraft,
  isSaved: boolean
): boolean {
  const lacksSecret =
    draft.kind !== 'tool_server' && !isSaved && !draft.secretRef && form.missing.includes('secret')
  return !lacksSecret && PelagoCompanyToolDraftSchema.safeParse(draft).success
}
