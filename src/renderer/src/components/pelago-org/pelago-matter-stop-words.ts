// The words of stopping a matter: what stops, what cannot be taken back, what still runs.
import type { Translate } from '@/i18n/use-translate'
import { hasRuntimeRpcErrorCode, RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import {
  DELEGATION_OPEN_PARTS_CODE,
  MAX_SHOWN_PARTS,
  type DelegationOpenPartsData,
  type MatterOutsideEffect,
  type MatterStopItem,
  type MatterStopItemKind,
  type MatterStopResult
} from '../../../../shared/ztc-bots/pelago-matter-stop-contract'

function kindLabel(kind: MatterStopItemKind, t: Translate): string {
  const labels: Record<MatterStopItemKind, [string, string]> = {
    task: ['pelago.org.matterStop.kind.task', 'Task'],
    workflow: ['pelago.org.matterStop.kind.workflow', 'Workflow'],
    sheet: ['pelago.org.matterStop.kind.sheet', 'Approval'],
    question: ['pelago.org.matterStop.kind.question', 'Question'],
    request: ['pelago.org.matterStop.kind.request', 'Request to a colleague'],
    reminder: ['pelago.org.matterStop.kind.reminder', 'Reminder'],
    subtask: ['pelago.org.matterStop.kind.subtask', 'Subtask']
  }
  return t(...labels[kind])
}

export function stopItemLine(item: MatterStopItem, t: Translate): string {
  const name = item.title || t('pelago.org.matterStop.unreadable', 'could not be read')
  return [item.kind === 'task' ? name : `${kindLabel(item.kind, t)}: ${name}`, item.who]
    .filter(Boolean)
    .join(' \u00b7 ')
}

export function effectLine({ kind, target }: MatterOutsideEffect, t: Translate): string {
  switch (kind) {
    case 'sent':
      return t('pelago.org.matterStop.effect.sent', 'Sent: {{target}}', { target })
    case 'published':
      return t('pelago.org.matterStop.effect.published', 'Published: {{target}}', { target })
    case 'paid':
      return t('pelago.org.matterStop.effect.paid', 'Paid: {{target}}', { target })
    case 'server':
      return t('pelago.org.matterStop.effect.server', 'Changed on server: {{target}}', { target })
    case 'service':
      return t('pelago.org.matterStop.effect.service', 'Changed in service: {{target}}', { target })
  }
}

/** At most five lines, then how many more. */
export function shortLines(lines: readonly string[], t: Translate): string[] {
  const more = lines.length - MAX_SHOWN_PARTS
  return more > 0
    ? [
        ...lines.slice(0, MAX_SHOWN_PARTS),
        t('pelago.org.matterStop.more', 'and {{count}} more', { count: more })
      ]
    : [...lines]
}

export const stillRunningWords = (stop: Pick<MatterStopResult, 'stillRunning'>, t: Translate): string | null =>
  stop.stillRunning.length > 0
    ? t('pelago.org.matterStop.stillRunning', 'Still running: {{names}}', {
        names: shortLines(stop.stillRunning.map((item) => stopItemLine(item, t)), t).join('; ')
      })
    : null

export const stoppedWords = (stop: MatterStopResult | undefined, t: Translate): string =>
  stop && stop.stopped.length > 0
    ? t('pelago.org.matterStop.doneWithParts', 'Matter stopped, with everything below it ({{count}}).', {
        count: stop.stopped.length
      })
    : t('ztc.org.delegation.canceledToast', 'Matter stopped.')

/** The open parts the host named when it refused a yes that did not say what becomes of them. */
export function openPartsOfRefusal(error: unknown): MatterStopItem[] | null {
  if (!(error instanceof RuntimeRpcCallError) || !hasRuntimeRpcErrorCode(error, DELEGATION_OPEN_PARTS_CODE)) {
    return null
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the host sends the parts with this code.
  const parts = (error.response.error.data as Partial<DelegationOpenPartsData> | undefined)?.parts
  return Array.isArray(parts) && parts.length > 0 ? parts : null
}
