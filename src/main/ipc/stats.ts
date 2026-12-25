import { ipcMain } from 'electron'
import type { StatsCollector } from '../stats/collector'
import { createTrustedIpcRegistrar } from './renderer-requests/main-renderer-sender-trust'

export function registerStatsHandlers(stats: StatsCollector): void {
  createTrustedIpcRegistrar(ipcMain).handle('stats:summary', 'main-only', () => {
    return stats.getSummary()
  })
}
