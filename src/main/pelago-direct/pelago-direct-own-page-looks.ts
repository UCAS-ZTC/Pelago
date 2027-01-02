// Commands that were found to open a page of the employee's own just now: what they show is no content from outside.
import { BoundedMap } from '../../shared/collections/bounded-map'

const looks = new BoundedMap<string, true>({ maxEntries: 200 })

export function noteOwnPageLook(command: string, isOwn: boolean): void {
  looks.delete(command.trim())
  if (isOwn) {
    looks.set(command.trim(), true)
  }
}

export const wasOwnPageLook = (command: string): boolean => looks.get(command.trim()) === true
