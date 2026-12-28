import { app, type Notification } from 'electron'
import { retainNotificationUntilRelease } from '../ipc/notifications/native-notification-lifecycle'
import { getTrustedUIRendererWindow } from '../ipc/ui'
import { isBackgroundLaunch } from '../window/activation/foreground-activation-policy'
import { safelyRevealWindow } from '../window/activation/focus-existing-window'

/** Retains the banner while it can still be clicked; a click brings the app window forward. */
export function revealAppOnNotificationClick(notification: Notification): void {
  const release = retainNotificationUntilRelease(notification, () => {
    notification.removeListener('click', onClick)
    notification.removeListener('failed', onFailed)
  })
  function onFailed(): void {
    release()
  }
  function onClick(): void {
    release()
    const window = getTrustedUIRendererWindow()
    if (!window || window.isDestroyed()) {
      return
    }
    if (process.platform === 'darwin' && !isBackgroundLaunch()) {
      app.focus({ steal: true })
    }
    safelyRevealWindow(window)
  }
  notification.on('click', onClick)
  notification.on('failed', onFailed)
}
