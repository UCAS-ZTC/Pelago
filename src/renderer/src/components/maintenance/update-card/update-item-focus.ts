/** Marks the title bar item that opens the update card, so focus can move between the two. */
export const UPDATE_ITEM_ATTRIBUTE = 'data-pelago-update-item'

export function isUpdateItemFocused(): boolean {
  return document.activeElement?.hasAttribute(UPDATE_ITEM_ATTRIBUTE) === true
}

export function focusUpdateItem(): void {
  document.querySelector<HTMLElement>(`[${UPDATE_ITEM_ATTRIBUTE}]`)?.focus()
}
