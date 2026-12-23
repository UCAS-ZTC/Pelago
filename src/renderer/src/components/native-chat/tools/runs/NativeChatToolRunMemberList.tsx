import { useCallback, useMemo } from 'react'
import type {
  NativeChatBlock,
  NativeChatToolCallBlock
} from '../../../../../../shared/native-chat/native-chat-types'
import { NativeChatDiffCard } from '../diffs/NativeChatDiffCard'
import { NativeChatTaskList } from '../tasks/NativeChatTaskList'
import { NativeChatToolLine } from '../lines/NativeChatToolLine'
import { useNativeChatVisualOwner } from '../../media/visuals/native-chat-visual-owner'
import {
  PelagoGroundedExtractToolCard,
  parsePelagoGroundedExtractOutput
} from '../../../pelago-evidence/PelagoGroundedExtractToolCard'
import {
  PelagoWebSnapshotToolBadge,
  parsePelagoWebFetchSnapshotOutput
} from '../../../pelago-evidence/PelagoWebSnapshotToolBadge'
import { resolveArtifactsTargetHostId } from '../../../pelago-evidence/pelago-artifacts-client'
import type { NativeChatDiffReveal } from '../../../../../../shared/native-chat/tools/native-chat-turn-diffs'
import type { NativeChatToolRunAsides } from './NativeChatToolRun'
import { buildNativeChatToolRunRows, type NativeChatToolRunRow } from './native-chat-tool-run-rows'
import { NativeChatToolRunMembers } from './NativeChatToolRunMembers'

/** Mount only while expanded so collapsed runs avoid member pairing and diff work. */
export function NativeChatToolRunMemberList({
  blocks,
  headerBlocks,
  previousTodoWrite,
  previousUpdatePlan,
  revealedDiff,
  onRevealDiff,
  disclosureId,
  asides
}: {
  /** Every tool block of the run; `headerBlocks` is those minus its asks. */
  blocks: NativeChatBlock[]
  headerBlocks: NativeChatBlock[]
  /** Rows the transcript draws among the calls, such as the thoughts between them. */
  asides?: NativeChatToolRunAsides
  previousTodoWrite?: NativeChatToolCallBlock
  previousUpdatePlan?: NativeChatToolCallBlock
  revealedDiff?: NativeChatDiffReveal
  onRevealDiff?: (element: HTMLElement) => void
  disclosureId?: string
}): React.JSX.Element {
  // One flat keyed row list with or without asides, so a row gaining its first never remounts a line.
  const visualOwner = useNativeChatVisualOwner()
  const rows = useMemo(
    () =>
      buildNativeChatToolRunRows({
        blocks,
        headerBlocks,
        asides,
        previousTodoWrite,
        previousUpdatePlan
      }),
    [asides, blocks, headerBlocks, previousTodoWrite, previousUpdatePlan]
  )

  const renderRow = useCallback(
    (row: NativeChatToolRunRow): React.ReactNode => {
      switch (row.kind) {
        case 'aside':
          return row.element
        case 'tasks':
          return (
            <NativeChatTaskList
              {...row.taskList}
              disclosureKey={
                disclosureId === undefined ? undefined : `tasks:${disclosureId}:${row.key}`
              }
            />
          )
        case 'edit':
          return row.files.map((file, fileIndex) => (
            <NativeChatDiffCard
              key={`${row.editKey}:${fileIndex}`}
              file={file}
              revealSignal={
                revealedDiff?.editKey === row.editKey && revealedDiff.fileIndex === fileIndex
                  ? revealedDiff.requestId
                  : undefined
              }
              onReveal={onRevealDiff}
              disclosureKey={
                disclosureId === undefined
                  ? undefined
                  : `diff:${disclosureId}:${row.editKey}:${fileIndex}`
              }
            />
          ))
        case 'line': {
          if (
            row.block.type === 'tool-call' &&
            row.block.name === 'extract_grounded' &&
            row.block.state !== 'running' &&
            !row.result?.isError
          ) {
            const grounded = parsePelagoGroundedExtractOutput(row.result?.output)
            if (grounded) {
              return (
                <PelagoGroundedExtractToolCard
                  payload={grounded}
                  hostId={resolveArtifactsTargetHostId(visualOwner?.target)}
                  target={visualOwner?.target}
                />
              )
            }
          }
          const webSnapshot =
            row.block.type === 'tool-call' &&
            row.block.name === 'web_fetch' &&
            row.block.state !== 'running' &&
            !row.result?.isError
              ? parsePelagoWebFetchSnapshotOutput(row.result?.output)
              : null
          const resolvedHostId = resolveArtifactsTargetHostId(visualOwner?.target)
          return (
            <>
              <NativeChatToolLine
                block={row.block}
                result={row.result}
                disclosureKey={
                  disclosureId === undefined ? undefined : `line:${disclosureId}:${row.lineIdentity}`
                }
              />
              {webSnapshot ? (
                <PelagoWebSnapshotToolBadge
                  snapshot={webSnapshot}
                  hostId={resolvedHostId}
                  target={visualOwner?.target}
                />
              ) : null}
            </>
          )
        }
      }
    },
    [disclosureId, onRevealDiff, revealedDiff, visualOwner?.target]
  )

  return (
    <NativeChatToolRunMembers
      rows={rows}
      renderRow={renderRow}
      measurementKey={disclosureId}
      revealRowKey={revealedDiff ? `edit:${revealedDiff.editKey}` : undefined}
    />
  )
}
