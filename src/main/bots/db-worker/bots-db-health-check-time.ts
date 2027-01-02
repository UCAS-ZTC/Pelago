// How long the health check of one database may take. SQLite reads the whole file and cannot be stopped within a table,
// so a limit too short for the size only throws the answer away: the reading goes on to its end all the same.
const BASE_MS = 2_500
/** A disk that is busy with other work; an idle one is many times as fast. */
const SLOW_BYTES_PER_MS = 10 * 1024
/** Whoever asked for the report waits for it. A bigger database is named as not checked in time. */
export const HEALTH_CHECK_MAX_MS = 30_000

export const healthCheckTimeMs = (bytes: number): number =>
  Math.min(HEALTH_CHECK_MAX_MS, BASE_MS + Math.round(bytes / SLOW_BYTES_PER_MS))
