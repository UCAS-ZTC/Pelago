// Dual-prefix CLI environment reader: PELAGO_* takes precedence, with ORCA_* compatibility fallback.

export type PelagoCliEnvSuffix = 'PAIRING_CODE' | 'REMOTE_PAIRING' | 'ENVIRONMENT'

export type ResolvedCliEnvVar = {
  name: string
  value: string
}

function readNonEmptyEnv(env: NodeJS.ProcessEnv, name: string): ResolvedCliEnvVar | null {
  const raw = env[name]
  if (typeof raw !== 'string') {
    return null
  }
  const trimmed = raw.trim()
  return trimmed.length > 0 ? { name, value: trimmed } : null
}

/** Reads `PELAGO_<suffix>` first; if unset or empty, falls back to `ORCA_<suffix>`. */
export function readPelagoCliEnvWithSource(
  suffix: PelagoCliEnvSuffix,
  env: NodeJS.ProcessEnv = process.env
): ResolvedCliEnvVar | null {
  return (
    readNonEmptyEnv(env, `PELAGO_${suffix}`) ?? readNonEmptyEnv(env, `ORCA_${suffix}`)
  )
}

export function readPelagoEnv(
  suffix: PelagoCliEnvSuffix,
  env: NodeJS.ProcessEnv = process.env
): string | undefined {
  return readPelagoCliEnvWithSource(suffix, env)?.value
}

export function readPelagoEnvironmentEnvWithSource(
  env: NodeJS.ProcessEnv = process.env
): ResolvedCliEnvVar | null {
  return readPelagoCliEnvWithSource('ENVIRONMENT', env)
}

export function readPelagoEnvironmentEnv(env: NodeJS.ProcessEnv = process.env): string | null {
  return readPelagoEnvironmentEnvWithSource(env)?.value ?? null
}

/** Resolves pairing code env with deterministic precedence: PELAGO_PAIRING_CODE -> PELAGO_REMOTE_PAIRING -> ORCA_PAIRING_CODE -> ORCA_REMOTE_PAIRING. */
export function readPelagoPairingCodeEnvWithSource(
  env: NodeJS.ProcessEnv = process.env
): ResolvedCliEnvVar | null {
  return (
    readNonEmptyEnv(env, 'PELAGO_PAIRING_CODE') ??
    readNonEmptyEnv(env, 'PELAGO_REMOTE_PAIRING') ??
    readNonEmptyEnv(env, 'ORCA_PAIRING_CODE') ??
    readNonEmptyEnv(env, 'ORCA_REMOTE_PAIRING')
  )
}

export function readPelagoPairingCodeEnv(env: NodeJS.ProcessEnv = process.env): string | null {
  return readPelagoPairingCodeEnvWithSource(env)?.value ?? null
}
