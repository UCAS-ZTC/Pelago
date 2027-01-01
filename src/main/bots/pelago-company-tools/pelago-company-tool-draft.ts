// Reads what an employee handed in as the draft of a company tool. Small slips a small model makes are put right;
// for everything else the error names the field and says what belongs there.
import {
  PELAGO_COMPANY_TOOL_KINDS,
  PELAGO_KEPT_SECRET_REFS_IN_TEXT,
  PelagoCompanyToolDraftSchema,
  type PelagoCompanyToolDraft,
  type PelagoCompanyToolKind
} from '../../../shared/ztc-bots/pelago-company-tool'
import { PelagoCompanyToolError } from './pelago-company-tool-error'

export type CompanyDirectory = {
  employees: readonly { id: string; name: string }[]
  departments: readonly { id: string; name: string }[]
}

type Fields = Record<string, unknown>

const isFields = (value: unknown): value is Fields =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const FOR_WHOM =
  '{"who":"everyone"}, or {"who":"departments","departmentIds":["<name or id>"]}, or {"who":"employees","employeeIds":["<name or id>"]}.'
const KEY_GOES =
  '{"as":"bearer"}, {"as":"header","name":"x-api-key"}, {"as":"query","name":"api_key"} or {"as":"basic","account":"<account name>"}.'
const RUN =
  '{"by":"url","url":"https://...","headers":{...}} or {"by":"command","command":"npx","args":["-y","<package>"],"env":{...}}.'

/** What belongs into a field; the longest name that fits the place of the problem is used. */
const RIGHT: Readonly<Record<string, string>> = {
  kind: '"computer" for a server over SSH, "web_service" for a web address called with a key, "tool_server" for an MCP server.',
  id: 'only to change a tool that exists: its id. Leave it out for a new one.',
  name: 'a short name on one line, at most 80 characters.',
  howToUse: 'at most 1000 characters: what it is for, how to call it, what to mind.',
  forWhom: FOR_WHOM,
  host: 'the host name or IP address alone, such as 203.0.113.7, without ssh://, account or port.',
  port: 'a whole number such as 22.',
  user: 'the account to sign in with, such as root.',
  signIn: '"password" or "key" (a private key).',
  use: '"free" when the machine belongs to the employees and nobody is to be asked, "ask" when changes on it need the owner.',
  secretRef: 'the code that stands in the owner\'s text in place of the password or key, such as k3f9a2b7. Never the password itself.',
  passphraseRef: 'the code of the passphrase of the private key, such as k3f9a2b7. Leave it out when there is none.',
  method: 'GET, POST, PUT or PATCH, as the documentation of the service says.',
  address: 'the full address employees call, starting with https://, without the key, such as https://api.example.com/v1/search.',
  keyGoes: KEY_GOES,
  withoutAsking: 'true when calls to exactly this address only look something up, false when they cost, send or change something.',
  run: RUN,
  'run.url': 'the full address of the tool server, starting with https://.',
  'run.headers': 'an object of texts, such as {"Authorization":"Bearer k3f9a2b7"}.',
  'run.command': 'the program alone, such as npx; everything after it belongs into "args".',
  'run.args': 'a list of texts, such as ["-y","<package>"]; [] when there are none.',
  'run.env': 'an object of texts, such as {"API_KEY":"k3f9a2b7"}.',
  'run.cwd': 'the full path of the folder the program starts in; leave it out unless the program reads its settings there.'
}

function rightFor(path: readonly PropertyKey[]): { field: string; words: string } {
  for (let length = path.length; length > 0; length -= 1) {
    const field = path.slice(0, length).join('.')
    const words = RIGHT[field]
    if (words) {
      return { field: path.join('.'), words }
    }
  }
  return { field: path.join('.') || 'draft', words: 'not as it should be.' }
}

/** The code out of the sign the chat shows for it, or as given. */
function bareCode(value: unknown): unknown {
  if (typeof value !== 'string') {
    return value
  }
  const codes = value.match(PELAGO_KEPT_SECRET_REFS_IN_TEXT)
  return codes?.length === 1 ? codes[0] : value
}

/** `[password k3f9a2b7]` in the chat's own brackets, wherever it stands in a text, becomes the code alone. */
const SIGN = /[\u3014\uff3b[(]\s*[^\u3014\u3015\uff3b\uff3d[\]()]{0,24}?(k\d[0-9a-z]{6})\s*[\u3015\uff3d\])]/g
const withoutSigns = (value: string): string => value.replace(SIGN, '$1')

const textsWithoutSigns = (value: unknown): unknown =>
  isFields(value)
    ? Object.fromEntries(
        Object.entries(value).map(([key, text]) => [key, typeof text === 'string' ? withoutSigns(text) : text])
      )
    : value

function repairedRun(value: unknown): unknown {
  if (!isFields(value)) {
    return value
  }
  const by = value.by ?? (value.url === undefined ? (value.command === undefined ? undefined : 'command') : 'url')
  return {
    ...value,
    ...(by === undefined ? {} : { by }),
    ...(typeof value.url === 'string' ? { url: withoutSigns(value.url) } : {}),
    ...(by === 'command'
      ? {
          args: Array.isArray(value.args)
            ? value.args.map((arg: unknown) => (typeof arg === 'string' ? withoutSigns(arg) : arg))
            : (value.args ?? [])
        }
      : {}),
    ...(value.headers === undefined ? {} : { headers: textsWithoutSigns(value.headers) }),
    ...(value.env === undefined ? {} : { env: textsWithoutSigns(value.env) })
  }
}

function repaired(given: Fields): Fields {
  // Null for "nothing" is common; an absent field says the same.
  const draft: Fields = Object.fromEntries(Object.entries(given).filter(([, value]) => value !== null))
  for (const field of ['secretRef', 'passphraseRef']) {
    if (field in draft) {
      draft[field] = bareCode(draft[field])
    }
  }
  if (typeof draft.forWhom === 'string') {
    draft.forWhom = { who: draft.forWhom }
  }
  if (draft.kind === 'computer') {
    draft.port = draft.port === undefined ? 22 : draft.port
    if (typeof draft.port === 'string' && /^\d{1,5}$/.test(draft.port.trim())) {
      draft.port = Number(draft.port)
    }
  }
  if (draft.kind === 'web_service') {
    if (typeof draft.keyGoes === 'string') {
      draft.keyGoes = { as: draft.keyGoes }
    }
    if (typeof draft.method === 'string') {
      draft.method = draft.method.trim().toUpperCase()
    }
    draft.withoutAsking ??= false
  }
  if (draft.kind === 'tool_server') {
    draft.run = repairedRun(draft.run)
  }
  return draft
}

const FIELDS_OF: Readonly<Record<PelagoCompanyToolKind, string>> = {
  computer: 'id, name, howToUse, forWhom, host, port, user, signIn, use, secretRef, passphraseRef',
  web_service: 'id, name, howToUse, forWhom, method, address, keyGoes, secretRef, withoutAsking',
  tool_server: 'id, name, howToUse, forWhom, run'
}

function namedIds(
  field: string,
  given: readonly string[],
  known: readonly { id: string; name: string }[],
  noun: string
): string[] {
  return given.map((wanted) => {
    const text = wanted.trim().toLowerCase()
    const byId = known.find(({ id }) => id.toLowerCase() === text)
    const byName = known.filter(({ name }) => name.trim().toLowerCase() === text)
    const found = byId ?? (byName.length === 1 ? byName[0] : undefined)
    if (!found) {
      const names = known.map(({ name, id }) => (byName.length > 1 ? `${name} (${id})` : name)).join(', ')
      throw new PelagoCompanyToolError(
        field,
        byName.length > 1
          ? `several ${noun} are called "${wanted}". Use the id: ${names}.`
          : `there is no "${wanted}". The ${noun} are: ${names || 'none yet'}.`
      )
    }
    return found.id
  })
}

function withIds(draft: PelagoCompanyToolDraft, directory: CompanyDirectory): PelagoCompanyToolDraft {
  const { forWhom } = draft
  if (forWhom.who === 'departments') {
    const field = 'forWhom.departmentIds'
    const ids = namedIds(field, forWhom.departmentIds, directory.departments, 'departments')
    return { ...draft, forWhom: { who: 'departments', departmentIds: [...new Set(ids)] } }
  }
  if (forWhom.who === 'employees') {
    const field = 'forWhom.employeeIds'
    const ids = namedIds(field, forWhom.employeeIds, directory.employees, 'employees')
    return { ...draft, forWhom: { who: 'employees', employeeIds: [...new Set(ids)] } }
  }
  return draft
}

export function parseCompanyToolDraft(
  given: unknown,
  directory: CompanyDirectory
): PelagoCompanyToolDraft {
  let value = given
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value)
    } catch {
      throw new PelagoCompanyToolError('draft', 'must be a JSON object.')
    }
  }
  if (!isFields(value)) {
    throw new PelagoCompanyToolError('draft', 'must be an object with "kind", "name", "forWhom" and the fields of its kind.')
  }
  const kind = PELAGO_COMPANY_TOOL_KINDS.find((known) => known === (value as Fields).kind)
  if (!kind) {
    throw new PelagoCompanyToolError('kind', `must be ${RIGHT.kind}`)
  }
  const draft = repaired(value)
  const parsed = PelagoCompanyToolDraftSchema.safeParse(draft)
  if (parsed.success) {
    return withIds(parsed.data, directory)
  }
  const [issue] = parsed.error.issues
  if (issue?.code === 'unrecognized_keys') {
    const field = [...issue.path, issue.keys[0] ?? ''].join('.')
    throw new PelagoCompanyToolError(
      field,
      issue.path.length > 0
        ? `is not known here. "${String(issue.path[0])}" is ${rightFor(issue.path).words}`
        : `is no field of a ${kind}. Its fields: ${FIELDS_OF[kind]}.`
    )
  }
  const { field, words } = rightFor(issue?.path ?? [])
  const top = issue?.path[0]
  const isMissing = issue?.path.length === 1 && top !== undefined && draft[String(top)] === undefined
  throw new PelagoCompanyToolError(field, `${isMissing ? 'is missing' : 'does not fit'}: ${words}`)
}
