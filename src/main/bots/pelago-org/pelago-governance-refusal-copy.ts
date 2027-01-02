// Why an approval or a rollback was refused, in the owner's language: their toast shows it as it is.
import { englishTranslate } from '../../../shared/i18n/english-translate'
import { getRuntimeDesktopSurface } from '../../runtime/construction/runtime-desktop-surface'

export function departmentMemoryChangedText(): string {
  const translate = getRuntimeDesktopSurface().translateNotification ?? englishTranslate
  return translate(
    'ztc.org.proposals.departmentMemoryChanged',
    'The department memory changed after this request was made, so approving it would undo the newer changes. Reject the request and have the employee send it again.'
  )
}

export function rollbackSecretRemovedText(): string {
  const translate = getRuntimeDesktopSurface().translateNotification ?? englishTranslate
  return translate(
    'ztc.org.audit.rollbackSecretRemoved',
    'This change cannot be undone. A key or password was removed from its saved copy, so restoring it would write incomplete text. Edit the content by hand instead.'
  )
}

type Place = { key: string; words: string }

/** The place a text was meant for, by the label of its file. */
function placeOf(targetLabel: string): Place {
  const label = targetLabel.replace(/\\/g, '/')
  if (label === '_shared/SOUL.md') {
    return { key: 'sharedSoul', words: "the company's shared instructions" }
  }
  if (label === '_shared/defaults.json') {
    return { key: 'sharedDefaults', words: 'the company defaults' }
  }
  if (label.startsWith('_shared/')) {
    return { key: 'sharedMemory', words: "the company's shared memory" }
  }
  if (label.startsWith('_departments/')) {
    return { key: 'departmentMemory', words: 'the department memory' }
  }
  if (label === 'SOUL.md') {
    return { key: 'employeeSoul', words: "the employee's role description" }
  }
  if (label === 'description') {
    return { key: 'employeeDescription', words: "the employee's description" }
  }
  if (label.startsWith('skills/')) {
    return { key: 'skill', words: 'a skill' }
  }
  return { key: 'employeeMemory', words: "the employee's private memory" }
}

export function stagedSecretRefusedText(targetLabel: string): string {
  const translate = getRuntimeDesktopSurface().translateNotification ?? englishTranslate
  const { key, words } = placeOf(targetLabel)
  return translate(
    'ztc.org.memory.secretRefused',
    'This looks like a real password or key and cannot be saved in {{place}}. Ask the owner to save it in Shared Brain \u2192 Tools and keys instead.',
    { place: translate(`ztc.org.memory.secretPlace.${key}`, words) }
  )
}
