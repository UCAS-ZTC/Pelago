// The short words before a name on a message Pelago passed on; the desktop and the phone draw the same.
import type { PelagoWorkHeading } from './pelago-work-notice'

type Say = (key: string, fallback: string) => string

export function pelagoWorkHeadingWord(heading: PelagoWorkHeading, t: Say): string {
  switch (heading) {
    case 'work-result':
      return t('pelago.workNotice.result', 'Report')
    case 'work-unfinished':
      return t('pelago.workNotice.unfinished', 'Not finished')
    case 'work-question':
      return t('pelago.workNotice.question', 'Needs help')
    case 'work-redo':
      return t('pelago.workNotice.redo', 'Sent back')
    case 'work-assigned':
      return t('pelago.workNotice.assigned', 'New task')
    case 'work-step':
      return t('pelago.workNotice.step', 'Workflow step')
    case 'work-check':
      return t('pelago.workNotice.check', 'Checks failed')
    case 'work-event':
      return t('pelago.workNotice.event', 'Automatic')
    case 'work-update':
      return t('pelago.workNotice.update', 'Work update')
    case 'work-change':
      return t('pelago.workNotice.change', 'Order changed')
    case 'work-unsent':
      return t('pelago.workNotice.unsent', 'Not passed on')
    case 'work-approval':
      return t('pelago.workNotice.approval', 'Asks to approve')
  }
}

/** Stands in where such a message names no one: the owner's own task or feedback, else Pelago. Null
 *  for every other heading. */
export function pelagoWorkHeadingUnnamed(heading: string, t: Say): string | null {
  if (heading === 'work-assigned' || heading === 'work-redo') {
    return t('pelago.workNotice.fromYou', 'You')
  }
  return heading.startsWith('work-') ? 'Pelago' : null
}
