/** How far up a page's own floating control reaches in the notices' corner; unset when none is in their way. */
export const NOTIFICATION_PAGE_CLEARANCE_VAR = '--notification-page-clearance'

/** Keep corner notifications anchored above the status bar as workspace layouts change. */
export const NOTIFICATION_CARD_STACK_BOTTOM = `max(2.5rem, var(${NOTIFICATION_PAGE_CLEARANCE_VAR}, 0px))`

/** The notification card stack's height plus its gap, unset while empty; the toaster sits above it. */
export const NOTIFICATION_CARD_STACK_HEIGHT_VAR = '--notification-card-stack-height'
