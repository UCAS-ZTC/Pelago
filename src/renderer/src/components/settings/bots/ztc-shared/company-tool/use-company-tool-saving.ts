// "Save and try once": each tool is saved, tried by the host, and stands with what came of it.
import { useEffect, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type {
  PelagoCompanyToolDraft,
  PelagoCompanyToolSaved
} from '../../../../../../../shared/ztc-bots/pelago-company-tool'
import { formatPelagoVaultError } from '../pelago-credential-vault-errors'
import { saveCompanyTool, tryCompanyTool } from './company-tool-client'
import { companyToolRefusal, sameToolOf } from './company-tool-refusal'
import type { LocalSecrets } from './pasted-tool'

export type FinishedTool = { draft: PelagoCompanyToolDraft; secrets: LocalSecrets }

export type CompanyToolSaving = {
  busy: boolean
  /** What was saved, by the tool's place in the dialog. */
  saved: ReadonlyMap<number, PelagoCompanyToolSaved>
  error: string | null
  /** Refused because the same tool is there: the owner may add it all the same. */
  isSameThere: boolean
  /** The result is in view instead of the form. */
  isShown: boolean
  trying: number | null
  /** Null in the place of one the owner leaves out. */
  save: (tools: readonly (FinishedTool | null)[], hosts: readonly string[], again?: boolean) => Promise<void>
  tryAgain: (index: number) => Promise<void>
  change: () => void
  clearError: () => void
}

/** Stops at the first that is refused; those before it stay saved. */
async function saveInTurn(
  tools: readonly (FinishedTool | null)[],
  hosts: readonly string[],
  saved: CompanyToolSaving['saved'],
  again: boolean
): Promise<{ done: Map<number, PelagoCompanyToolSaved>; caught?: unknown }> {
  const done = new Map(saved)
  try {
    for (const [index, tool] of tools.entries()) {
      if (!tool) {
        continue
      }
      const { draft, secrets } = tool
      const before = done.get(index)
      done.set(
        index,
        await saveCompanyTool(
          // An emptied text has to be sent, else the old one stays.
          before ? { ...draft, id: before.id, howToUse: draft.howToUse ?? '' } : draft,
          secrets,
          hosts,
          again
        )
      )
    }
    return { done }
  } catch (error) {
    return { done, caught: error ?? new Error('Unknown error') }
  }
}

export function useCompanyToolSaving(onSaved: () => void | Promise<void>): CompanyToolSaving {
  const t = useTranslate()
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState<ReadonlyMap<number, PelagoCompanyToolSaved>>(new Map())
  const [error, setError] = useState<string | null>(null)
  const [isSameThere, setIsSameThere] = useState(false)
  const [isShown, setIsShown] = useState(false)
  const [trying, setTrying] = useState<number | null>(null)
  const busyRef = useRef(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const save: CompanyToolSaving['save'] = async (tools, hosts, again = false) => {
    if (busyRef.current) {
      return
    }
    busyRef.current = true
    setBusy(true)
    setError(null)
    const { done, caught } = await saveInTurn(tools, hosts, saved, again)
    busyRef.current = false
    const refusal = caught === undefined ? null : companyToolRefusal(caught, t)
    if (done.size > saved.size || !refusal) {
      await Promise.resolve(onSaved()).catch(() => undefined)
    }
    if (mounted.current) {
      setSaved(done)
      setError(refusal)
      setIsSameThere(sameToolOf(caught) !== null)
      setIsShown(!refusal)
      setBusy(false)
    }
  }

  const tryAgain = async (index: number): Promise<void> => {
    const tool = saved.get(index)
    if (!tool || trying !== null) {
      return
    }
    setTrying(index)
    const tried = await tryCompanyTool({ id: tool.id, kind: tool.kind }).catch((caught: unknown) => ({
      ok: false,
      words: formatPelagoVaultError(
        caught,
        t,
        t('pelago.companyTool.tryFailed', 'It could not be tried just now.')
      )
    }))
    if (mounted.current) {
      setSaved((now) => new Map(now).set(index, { ...tool, tried }))
      setTrying(null)
    }
  }

  return {
    busy,
    saved,
    error,
    isSameThere,
    isShown,
    trying,
    save,
    tryAgain,
    change: () => setIsShown(false),
    clearError: () => setError(null)
  }
}
