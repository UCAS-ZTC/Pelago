/** The host owns the session IDs. Only owner notifications carry per-room retry choices. */
export type BotModelSyncWarning = {
  retryId: string
  homeFailed: boolean
  groupFailures: number
  lookupFailed: boolean
  targets?: { retryId: string; room?: string }[]
}

export function isBotModelSyncWarning(value: unknown): value is BotModelSyncWarning {
  return !!value && typeof value === 'object' &&
    'retryId' in value && typeof value.retryId === 'string' && value.retryId.length === 36 &&
    'homeFailed' in value && typeof value.homeFailed === 'boolean' &&
    'groupFailures' in value && typeof value.groupFailures === 'number' &&
    Number.isSafeInteger(value.groupFailures) && value.groupFailures >= 0 &&
    'lookupFailed' in value && typeof value.lookupFailed === 'boolean' &&
    (!('targets' in value) || (Array.isArray(value.targets) && value.targets.every(
      (target) => target && typeof target.retryId === 'string' && target.retryId.length === 36 &&
        (target.room === undefined || typeof target.room === 'string')
    )))
}

export function modelSyncWarningText(warning: BotModelSyncWarning): string {
  return [
    'Model settings saved.',
    warning.homeFailed ? 'The main chat did not switch.' : '',
    warning.lookupFailed ? 'Group chats could not be checked.' : '',
    warning.groupFailures ? `Group sessions that did not switch: ${warning.groupFailures}.` : '',
    'Retry synchronization in Pelago.'
  ].filter(Boolean).join(' ')
}
