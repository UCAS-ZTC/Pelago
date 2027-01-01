// Undo planning: audit matching, case-variant fallback, conflict evaluation, batch & partial-snapshot selection.
import { lstat } from 'node:fs/promises'
import { basename } from 'node:path'
import { isDescendantOrEqual } from '../../filesystem/local-file-io/filesystem-path-containment'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { windowsFsPath } from '../../wsl/filesystem/wsl-unc-drive-fs-path'
import { changesInForce } from './pelago-employee-file-undo-active'
import {
  createOwnershipClassifier,
  detectLiveMismatch,
  findPairedMovePeerAudit,
  formatUndoHistoryList,
  isEligibleOwnership,
  readLiveFileWithMtime,
  resolveAuthorizedUndoTarget,
  selectDefaultUndoBatch,
  tryLoadBeforeBytes,
  type LiveFileCheck,
  type ResolvedUndoTarget
} from './pelago-employee-file-undo-history'
import {
  decodeFileAuditSnapshots,
  describeConflictActor,
  formatUndoClockTime,
  overrideFlagHint,
  redoFlagHint,
  sameNormalizedPath,
  stepsFlagHint,
  type EmployeeFileUndoInput,
  type EmployeeFileUndoResult,
  type ParsedFileAudit
} from './pelago-employee-file-undo-types'

export {
  detectLiveMismatch,
  readLiveFileWithMtime,
  resolveAuthorizedUndoTarget,
  tryLoadBeforeBytes,
  type LiveFileCheck,
  type ResolvedUndoTarget
}

export type UndoExecutionPlan =
  | { kind: 'reply'; result: EmployeeFileUndoResult }
  | {
      kind: 'restore'
      target: ResolvedUndoTarget
      selectedBatch: ParsedFileAudit[]
      targetAudit: ParsedFileAudit
      targetBytes: Buffer | null
      live: LiveFileCheck
      hasConflict: boolean
      conflictSummary: string | null
      pairedMovePeer?: ParsedFileAudit
      /** Earlier changes of this same turn that stay when no number of steps was given. */
      leftInTurn: number
    }

const reply = (text: string, isError: boolean): UndoExecutionPlan => ({
  kind: 'reply',
  result: { text, isError }
})

export async function planEmployeeFileUndo(
  runtime: OrcaRuntimeService,
  input: EmployeeFileUndoInput
): Promise<UndoExecutionPlan> {
  if (input.steps !== undefined && (!Number.isInteger(input.steps) || input.steps < 1)) {
    return reply('steps must be an integer >= 1.', true)
  }
  let target: ResolvedUndoTarget
  try {
    target = await resolveAuthorizedUndoTarget(
      input.launchDirectory,
      input.rawPath,
      input.writableAllowedDirs
    )
  } catch (error) {
    return reply(error instanceof Error ? error.message : String(error), true)
  }

  const rawAudits = await runtime.pelagoOrg.listFileAudits(2000, basename(target.targetAbs)).catch(() => [])
  const classify = await createOwnershipClassifier(runtime, input.botId, input.sessionId)
  const decoded: ParsedFileAudit[] = []
  for (const record of rawAudits) {
    const parsed = decodeFileAuditSnapshots(record)
    if (!parsed) {
      continue
    }
    decoded.push({ record, ...parsed, ownership: await classify(record, parsed.after.sessionId) })
  }

  let fileAudits = decoded.filter((a) => sameNormalizedPath(a.canonicalPath, target.targetAbs))
  if (fileAudits.length === 0) {
    const exactExists = await lstat(windowsFsPath(target.targetAbs)).then(() => true, () => false)
    if (!exactExists) {
      const ciMatches = decoded.filter(
        (a) =>
          isDescendantOrEqual(a.canonicalPath, target.realRoot) &&
          sameNormalizedPath(a.canonicalPath, target.targetAbs, true)
      )
      const uniquePaths = [...new Set(ciMatches.map((a) => a.canonicalPath))]
      if (uniquePaths.length === 1) {
        try {
          target = await resolveAuthorizedUndoTarget(
            input.launchDirectory,
            uniquePaths[0]!,
            input.writableAllowedDirs
          )
          fileAudits = ciMatches
        } catch (error) {
          return reply(error instanceof Error ? error.message : String(error), true)
        }
      }
    }
  }

  const inForce = changesInForce(decoded)
  const activeAudits = fileAudits.filter((a) => inForce.includes(a))
  const headIdx = activeAudits.findIndex((a) => isEligibleOwnership(a.ownership))
  if (headIdx === -1) {
    const latestOther = activeAudits[0]
    if (latestOther) {
      const who = describeConflictActor(latestOther.ownership)
      const when = formatUndoClockTime(latestOther.record.createdAt)
      return reply(
        latestOther.ownership.kind === 'other_chat'
          ? `Cannot undo ${target.displayPath}: its recorded change (${when}) was made in another chat, not in this chat.`
          : `Cannot undo ${target.displayPath}: only your own changes (or a subordinate's under your task) can be undone here; this file was changed by ${who} at ${when}.`,
        true
      )
    }
    const hadRolledBack = fileAudits.some((a) => isEligibleOwnership(a.ownership))
    return reply(
      hadRolledBack
        ? `There are no remaining changes to undo for ${target.displayPath}.`
        : `No recorded snapshot exists for ${target.displayPath} (it may have been changed outside Pelago or before snapshot recording). Cannot restore the original file automatically; if you edit the text back manually, tell the owner it is not the original file.`,
      true
    )
  }

  let live: LiveFileCheck
  try {
    live = await readLiveFileWithMtime(target.targetAbs)
  } catch (error) {
    return reply(error instanceof Error ? error.message : String(error), true)
  }

  const newerConflicting = activeAudits.slice(0, headIdx)
  const eligibleChain: ParsedFileAudit[] = []
  let barrierAfterChain: ParsedFileAudit | null = null
  for (let i = headIdx; i < activeAudits.length; i += 1) {
    const item = activeAudits[i]!
    if (isEligibleOwnership(item.ownership)) {
      eligibleChain.push(item)
    } else {
      barrierAfterChain = item
      break
    }
  }

  if (input.list === true) {
    return reply(
      await formatUndoHistoryList({
        displayPath: target.displayPath,
        eligibleChain,
        newerConflicting,
        live,
        botName: input.botName,
        turnId: input.turnId
      }),
      false
    )
  }

  if (input.steps !== undefined && input.steps > eligibleChain.length) {
    if (barrierAfterChain) {
      const who = describeConflictActor(barrierAfterChain.ownership)
      const when = formatUndoClockTime(barrierAfterChain.record.createdAt)
      return reply(
        `Cannot undo ${input.steps} steps on ${target.displayPath}: step ${eligibleChain.length + 1} would cross a change made by ${who} at ${when}. You can safely undo up to ${eligibleChain.length} step(s) (${stepsFlagHint(eligibleChain.length, input.invokedViaEmployeeCli)}).`,
        true
      )
    }
    return reply(
      `Only ${eligibleChain.length} recorded change${eligibleChain.length === 1 ? '' : 's'} exist for ${target.displayPath}; cannot undo ${input.steps} steps.`,
      true
    )
  }

  // "Undo" said again goes one step further back, as everywhere; what was undone comes back only when asked for.
  const undone = eligibleChain.findIndex((entry) => entry.after.isUndo !== true)
  const alreadyUndone = undone === -1 ? eligibleChain.length : undone
  if (input.redo === true && alreadyUndone === 0) {
    return reply(`Nothing was undone last for ${target.displayPath}, so there is nothing to bring back.`, true)
  }
  if (input.redo !== true && input.steps === undefined && alreadyUndone === eligibleChain.length) {
    return reply(
      `There are no earlier changes to undo for ${target.displayPath}. To bring back what was undone, use ${redoFlagHint(input.invokedViaEmployeeCli)}.`,
      true
    )
  }
  const selectedBatch =
    input.redo === true
      ? eligibleChain.slice(0, 1)
      : input.steps !== undefined
        ? eligibleChain.slice(0, input.steps)
        : [
            ...eligibleChain.slice(0, alreadyUndone),
            ...selectDefaultUndoBatch(eligibleChain.slice(alreadyUndone), input.turnId)
          ]
  const targetAudit = selectedBatch.at(-1)!
  const rest = eligibleChain.slice(selectedBatch.length)
  const leftInTurn =
    input.redo !== true && input.steps === undefined && rest[0]?.after.turnId === input.turnId && rest.length > 0
      ? selectDefaultUndoBatch(rest).length
      : 0

  const conflictReasons: string[] = []
  if (newerConflicting.length > 0) {
    const newest = newerConflicting[0]!
    conflictReasons.push(
      `changed later at ${formatUndoClockTime(newest.record.createdAt)} by ${describeConflictActor(newest.ownership)}`
    )
    const afterNewestMismatch = detectLiveMismatch(newest, live)
    if (afterNewestMismatch) {
      conflictReasons.push(afterNewestMismatch)
    }
  } else {
    const diskMismatch = detectLiveMismatch(eligibleChain[0]!, live)
    if (diskMismatch) {
      conflictReasons.push(diskMismatch)
    }
  }
  const conflictSummary = conflictReasons.length > 0 ? conflictReasons.join('; and ') : null
  if (conflictSummary && selectedBatch.some(({ after }) => after.isObserved)) {
    return reply(
      `Cannot undo ${target.displayPath}: it was ${conflictSummary}. That newer work may be the owner's or a colleague's, so it stays. Leave the file alone and save yours under another name.`,
      true
    )
  }
  if (conflictSummary && !input.evenIfChanged) {
    const targetTime = formatUndoClockTime(targetAudit.record.createdAt)
    return reply(
      `Cannot undo ${target.displayPath} without confirmation: it was ${conflictSummary}. Restoring the version from before ${targetTime} would overwrite that newer change. Ask the owner first, and only re-run with ${overrideFlagHint(input.invokedViaEmployeeCli)} after they explicitly agree.`,
      true
    )
  }

  const loaded = await tryLoadBeforeBytes(targetAudit.before)
  if (!loaded.ok) {
    let fallbackStep: { step: number; audit: ParsedFileAudit } | null = null
    for (let idx = selectedBatch.length - 2; idx >= 0; idx -= 1) {
      const candidate = selectedBatch[idx]!
      if ((await tryLoadBeforeBytes(candidate.before)).ok) {
        fallbackStep = { step: idx + 1, audit: candidate }
        break
      }
    }
    const targetTime = formatUndoClockTime(targetAudit.record.createdAt)
    const fallbackNote = fallbackStep
      ? ` The furthest back this file can still be restored is step ${fallbackStep.step} (before ${formatUndoClockTime(fallbackStep.audit.record.createdAt)}); use ${stepsFlagHint(fallbackStep.step, input.invokedViaEmployeeCli)} to restore to that point.`
      : ' No usable snapshot remains for this batch, so the exact original file cannot be restored automatically; if you re-edit the text manually, let the owner know it is not the original file.'
    return reply(
      `Cannot restore ${target.displayPath} to before ${targetTime}: ${loaded.reason}.${fallbackNote}`,
      true
    )
  }

  const pairedMovePeer =
    selectedBatch.filter((entry) => input.redo === true || entry.after.isUndo !== true).length === 1
      ? findPairedMovePeerAudit(inForce, targetAudit)
      : undefined
  return {
    kind: 'restore',
    target,
    selectedBatch,
    targetAudit,
    targetBytes: loaded.bytes,
    live,
    hasConflict: conflictSummary !== null,
    conflictSummary,
    leftInTurn,
    ...(pairedMovePeer ? { pairedMovePeer } : {})
  }
}
