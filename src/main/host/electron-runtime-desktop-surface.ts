import { BrowserWindow, Notification, powerMonitor, webContents } from 'electron'
import { sanitizePelagoUserText } from '../../shared/i18n/pelago-brand-copy'
import { isResourceWindowVisible } from '../window/visibility/resource-view-admission'
import { readDesktopAwayState } from '../notifications/desktop-away-state'
import { showDesktopNotification } from '../notifications/desktop-notification'
import { revealAppOnNotificationClick } from './electron-notification-reveal'
import type { RuntimeDesktopSurface } from '../runtime/construction/runtime-desktop-surface'
import { electronRendererWindows } from './electron-renderer-windows'
import { translateMain } from '../i18n/main-i18n'
import { encodeRepoIconPng } from './electron-repo-icon-png'
import { prepareElectronDocxImage } from './electron-docx-image'
import { fetchWithElectronManualRedirects } from './electron-manual-redirect-fetch'
import { electronBrowserTabFaviconFetch } from './electron-browser-tab-favicon-fetch'
import { holdPowerSaveBlocker } from '../power/power-save-blocker-hold'
import {
  type ChosenNotificationSound,
  resolveChosenNotificationSound
} from './electron-notification-chosen-sound'

export const electronRuntimeDesktopSurface: RuntimeDesktopSurface = {
  translateNotification: translateMain,
  isAwayForMobileNotifications: () => readDesktopAwayState(powerMonitor),
  getSystemIdleTimeSeconds: () => {
    try {
      const secs = powerMonitor.getSystemIdleTime()
      return typeof secs === 'number' && Number.isFinite(secs) && secs >= 0 ? secs : null
    } catch {
      return null
    }
  },
  showNotification: ({ title, body, sound, revealOnClick }) => {
    if (!Notification.isSupported()) {
      return false
    }
    const safeTitle = sanitizePelagoUserText(title)
    const safeBody = sanitizePelagoUserText(body)
    const show = ({ silent, play }: ChosenNotificationSound): void => {
      const notification = new Notification({ title: safeTitle, body: safeBody, silent })
      if (revealOnClick) {
        revealAppOnNotificationClick(notification)
      }
      showDesktopNotification(notification)
      play?.()
    }
    const chosen = resolveChosenNotificationSound(sound)
    if (chosen instanceof Promise) {
      void chosen.then(show)
    } else {
      show(chosen)
    }
    return true
  },
  sendToRenderers: (channel, payload) => {
    for (const window of BrowserWindow.getAllWindows()) {
      if (window.isDestroyed()) {
        continue
      }
      try {
        window.webContents.send(channel, payload)
      } catch {
        // A renderer can disappear between isDestroyed() and send().
      }
    }
  },
  ...electronRendererWindows,
  holdDisplayAwake: () => holdPowerSaveBlocker('prevent-display-sleep'),
  readScreenState: () => {
    // The shortest display-sleep setting is a minute, so a shorter idle can't mean a sleeping display.
    const state = powerMonitor.getSystemIdleState(60)
    return state === 'locked' || state === 'idle' ? state : 'active'
  },
  onScreenLocked: (listener) => {
    powerMonitor.on('lock-screen', listener)
    return () => powerMonitor.off('lock-screen', listener)
  },
  isResourceViewVisible: (rendererId) => {
    const renderer = webContents.fromId(rendererId)
    return isResourceWindowVisible(renderer ? BrowserWindow.fromWebContents(renderer) : null)
  },
  // Phone icons (repo icons, browser tab favicons) are fetched and shrunk to data URLs here.
  encodeRepoIconPng,
  prepareDocxImage: prepareElectronDocxImage,
  fetchRepoIcon: (url, init) => fetchWithElectronManualRedirects(url, init),
  browserTabFaviconFetch: electronBrowserTabFaviconFetch
}
