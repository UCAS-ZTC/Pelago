// What stands in the dialog: the pasted text, the tools read out of it, and what the owner changed on them.
import { useDeferredValue, useMemo, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { getRendererAppPlatform } from '@/app-shell/platform/renderer-app-platform'
import type { PelagoCredentialVaultSummary } from '../../../../../../../shared/ztc-bots/pelago-credential-vault-schema'
import type { ToolForm } from './company-tool-form'
import { NO_TOOL, readPastedTool, withSecretsHidden, type LocalSecrets } from './pasted-tool'

/** So many signs at once were pasted, not typed. */
const PASTED_FROM = 6

/** Null for an entry that is no server. */
export function formOfServer(entry: PelagoCredentialVaultSummary): ToolForm | null {
  const { computer } = entry
  if (!computer) {
    return null
  }
  const { host, port, user, signIn, use } = computer
  return {
    draft: {
      kind: 'computer',
      id: entry.id,
      name: entry.label,
      forWhom: { who: 'everyone' },
      ...(entry.howToUse ? { howToUse: entry.howToUse } : {}),
      host,
      port,
      user,
      signIn,
      use
    },
    missing: [],
    typedSecret: ''
  }
}

const EMPTY_SERVER: ToolForm = {
  draft: {
    kind: 'computer',
    name: '',
    forWhom: { who: 'everyone' },
    host: '',
    port: 22,
    user: 'root',
    signIn: 'password',
    use: 'ask'
  },
  missing: ['secret'],
  typedSecret: ''
}

export function useCompanyToolForms(server: PelagoCredentialVaultSummary | null, initialText = '') {
  const t = useTranslate()
  const [initial] = useState(() => withSecretsHidden(initialText, new Map(), t))
  const [text, setText] = useState(initial.text)
  const [known, setKnown] = useState<LocalSecrets>(initial.secrets)
  const [own, setOwn] = useState<ToolForm | null>(() => (server ? formOfServer(server) : null))
  // Changes hold for the tool they were made on: another text brings another tool.
  const [changed, setChanged] = useState<ReadonlyMap<string, ToolForm>>(new Map())
  const read = useDeferredValue(text)
  const pasted = useMemo(
    () => (read.trim() ? readPastedTool(read, getRendererAppPlatform(), known) : NO_TOOL),
    [known, read]
  )
  const keys = pasted.tools.map((tool, index) => `${index}:${JSON.stringify(tool)}`)
  const forms = own
    ? [own]
    : pasted.tools.map(
        (tool, index): ToolForm => changed.get(keys[index] ?? '') ?? { ...tool, typedSecret: '' }
      )
  const hide = (next: string): void => {
    const hidden = withSecretsHidden(next, known, t)
    setText(hidden.text)
    setKnown(hidden.secrets)
  }
  return {
    text,
    /** A pasted key gives way to a sign at once, a typed one when the box is left. */
    setText: (next: string) => (next.length - text.length >= PASTED_FROM ? hide(next) : setText(next)),
    hideSecrets: () => hide(text),
    /** For a key that came without its address. */
    addAddress: (address: string) => hide(`${address.trim()}\n${text}`),
    pasted,
    forms,
    /** Filled in field by field instead of read. */
    isByHand: own !== null,
    startServer: () => setOwn(EMPTY_SERVER),
    change: (index: number, form: ToolForm) =>
      own ? setOwn(form) : setChanged((now) => new Map(now).set(keys[index] ?? '', form)),
    isDirty: text.trim() !== '' || (own !== null && own !== EMPTY_SERVER)
  }
}
