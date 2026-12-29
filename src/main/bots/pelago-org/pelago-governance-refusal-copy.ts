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

export function memorySecretRefusedText(): string {
  const translate = getRuntimeDesktopSurface().translateNotification ?? englishTranslate
  return translate(
    'ztc.org.memory.secretRefused',
    'This looks like a real password or key and cannot be saved in memory. Ask the owner to save it in Shared Brain \u2192 Passwords and keys instead.'
  )
}
