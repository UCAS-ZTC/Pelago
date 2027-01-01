// Public host entry points for Pelago post-restart self-check (used by startup wiring, RPC, and Morning Checkup).
export {
  dismissPelagoRestartCheckFinding,
  disposePelagoRestartCheck,
  getCachedPelagoRestartCheckReport,
  getOrCreatePelagoRestartCheck,
  getPelagoRestartCheckReport,
  initPelagoRestartCheck,
  schedulePelagoRestartCheck
} from './pelago-restart-check-host-api'
export {
  DEFAULT_RESTART_CHECK_DELAY_MS,
  RESTART_CHECK_EXTRA_CATEGORY_TIMEOUT_MS,
  RESTART_CHECK_PERIODIC_INTERVAL_MS,
  PelagoRestartCheckService,
  type PelagoRestartCheckDeps,
  type PelagoRestartCheckPagedSource
} from './pelago-restart-check-service'
