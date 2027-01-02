// What stands in the dialog: the pasted text, the tools read out of it, and what the owner changed on them.
import { useDeferredValue, useMemo, useState } from 'react'
import { getRendererAppPlatform } from '@/app-shell/platform/renderer-app-platform'
import type { PelagoCredentialVaultSummary } from '../../../../../../../shared/ztc-bots/pelago-credential-vault-schema'
import type { ToolForm } from './company-tool-form'
import { readPastedTool, type PastedTool } from './pasted-tool'

const NO_TOOL: PastedTool = {
  tools: [],
  secrets: new Map(),
  hosts: [],
  textWithCodes: '',
  why: null,
  skipped: []
}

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

export function useCompanyToolForms(server: PelagoCredentialVaultSummary | null) {
  const [text, setText] = useState('')
  const [own, setOwn] = useState<ToolForm | null>(() => (server ? formOfServer(server) : null))
  // Changes hold for the tool they were made on: another text brings another tool.
  const [changed, setChanged] = useState<ReadonlyMap<string, ToolForm>>(new Map())
  const read = useDeferredValue(text)
  const pasted = useMemo(
    () => (read.trim() ? readPastedTool(read, getRendererAppPlatform()) : NO_TOOL),
    [read]
  )
  const keys = pasted.tools.map((tool, index) => `${index}:${JSON.stringify(tool)}`)
  const forms = own
    ? [own]
    : pasted.tools.map(
        (tool, index): ToolForm => changed.get(keys[index] ?? '') ?? { ...tool, typedSecret: '' }
      )
  return {
    text,
    setText,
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
