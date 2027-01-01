// What the owner asked for, set beside a result at the moment somebody judges it.
//
// A manager wrote "amounts by formula" where the owner had said "quantities, prices and amounts by formula", and then
// checked the work against those own words. It passed on both levels, though each of them had the owner's words. Shown
// those words again, both wondered whether the quantities were meant too, and still passed it without a word.
import { fenceQuotedText, inlineUntrusted } from '../../../shared/quoted-text-fence'
import type {
  PelagoDelegationRecord,
  PelagoDelegationSharedFile
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import { ordersAbove } from './pelago-delegation-order'
import { rewriteTextFromStagedSharedFiles } from './pelago-handed-file-rewrite'
import type { PelagoOrgRemote } from './pelago-org-ops'

const MAX_CHARS = 6_000

/** The copy somebody holds, under every name it had on its way down: the first words name the file where the owner
 *  keeps it, and nobody below may look there. */
export function filesUnderAllNames(
  files: readonly PelagoDelegationSharedFile[] | undefined,
  above: readonly Pick<PelagoDelegationRecord, 'sharedFiles'>[]
): PelagoDelegationSharedFile[] {
  return (files ?? []).flatMap((file) => {
    const names = [file]
    for (const { sharedFiles } of above.toReversed()) {
      const earlier = sharedFiles?.find(({ path }) => path === names.at(-1)!.sourcePath)
      if (earlier?.sourcePath) {
        names.push({ ...file, sourcePath: earlier.sourcePath })
      }
    }
    return names
  })
}

/** What the owner said about the order a task belongs to, then and since. Empty when it did not begin with the owner. */
export async function ownerWordsOfOrder(
  store: Pick<PelagoOrgRemote, 'getDelegation' | 'listOrderNotes'>,
  record: PelagoDelegationRecord
): Promise<string[]> {
  const top = (await ordersAbove(store, record))[0] ?? record
  const notes = await store.listOrderNotes([top.delegationId])
  return [
    ...(top.issuerBotId === null ? [top.body, top.acceptanceCriteria ?? ''] : []),
    ...notes.map(({ ownerWords }) => ownerWords ?? '')
  ].filter(Boolean)
}

/** Nothing when the matter did not begin with the owner. Never stops a result from being shown. */
export async function askedForLines(
  store: Pick<PelagoOrgRemote, 'getDelegation' | 'listOrderNotes'>,
  record: PelagoDelegationRecord
): Promise<string[]> {
  if (record.issuerBotId === null) {
    return []
  }
  try {
    const above = await ordersAbove(store, record)
    const top = above[0] ?? record
    const notes = await store.listOrderNotes([top.delegationId])
    const words =
      top.issuerBotId === null
        ? [top.body, ...(top.acceptanceCriteria ? [top.acceptanceCriteria] : [])]
        : notes.flatMap(({ kind, ownerWords }) => (kind === 'origin' && ownerWords ? [ownerWords] : []))
    if (words.length === 0) {
      return []
    }
    const later = notes.flatMap(({ kind, text, ownerWords }) =>
      kind === 'origin' || !ownerWords
        ? []
        : [kind === 'answer' ? `Asked "${inlineUntrusted(text, 600)}", the owner answered: ${ownerWords}` : `Later: ${ownerWords}`]
    )
    const all = [...words, ...later].join('\n')
    const text = rewriteTextFromStagedSharedFiles(
      all.length > MAX_CHARS ? `${all.slice(0, MAX_CHARS)}\n(the rest stands in your own task)` : all,
      filesUnderAllNames(above.at(-1)?.sharedFiles, above.slice(0, -1))
    )
    return [
      '',
      'What the owner asked for, word for word. Judge by it, not only by how it was handed on. Where the result falls short of it, or you wonder what it means, do not let that pass in silence: have it put right, or say it openly when you pass the result on.',
      fenceQuotedText(text)
    ]
  } catch (error) {
    console.warn('[pelago-org] could not read what was asked for', error)
    return []
  }
}
