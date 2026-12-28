// Message ids of automatic failover retries.
import { randomBytes } from 'node:crypto'

/** The chat host only takes ids shaped `<13-digit time>-<32 hex>`, so the mark sits in the hex digits. It is
 *  saved with the message, which stops a retry from being retried after a restart too. */
const MARK = 'fa110e72e7c4'
const ID_RE = new RegExp(`^\\d{13}-${MARK}[0-9a-f]{20}$`)

export function mintFailoverRetryMessageId(now: number): string {
  return `${String(now).padStart(13, '0')}-${MARK}${randomBytes(10).toString('hex')}`
}

export function isFailoverRetryMessageId(messageId: string): boolean {
  return ID_RE.test(messageId)
}
