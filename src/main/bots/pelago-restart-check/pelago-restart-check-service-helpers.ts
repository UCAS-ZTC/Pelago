// Bounded execution & paging helpers extracted from PelagoRestartCheckService to keep file sizes clean.
import type {
  PelagoRestartCheckFinding,
  PelagoRestartCheckSourceName,
  PelagoRestartCheckUncheckedPart
} from '../../../shared/ztc-bots/pelago-restart-check-contract'
import { runWithBoundedTimeout } from './pelago-restart-check-sanitize'

export type PelagoRestartCheckPagedSource<T> =
  | readonly T[]
  | { items: readonly T[]; truncated?: boolean }

export type ExtraCategoryRunResult = {
  findings: PelagoRestartCheckFinding[]
  uncheckedParts: PelagoRestartCheckUncheckedPart[]
}

export function unwrapPaged<T>(
  raw: PelagoRestartCheckPagedSource<T> | null
): { items: readonly T[] | null; truncated: boolean } {
  if (raw === null) {
    return { items: null, truncated: false }
  }
  if (Array.isArray(raw)) {
    return { items: raw, truncated: false }
  }
  const paged = raw as { items: readonly T[]; truncated?: boolean }
  return { items: paged.items, truncated: Boolean(paged.truncated) }
}

/** Runs one optional readiness/tool category with its own hard timeout; failures never affect other categories. */
export async function runBoundedExtraCategory(args: {
  source: Extract<PelagoRestartCheckSourceName, 'employee_readiness' | 'company_tools'>
  timeoutMs: number
  parentSignal: AbortSignal
  now: () => number
  logWarn: (message: string) => void
  runner: ((signal: AbortSignal) => Promise<ExtraCategoryRunResult>) | undefined
}): Promise<ExtraCategoryRunResult> {
  if (!args.runner) {
    return { findings: [], uncheckedParts: [] }
  }
  const outcome = await runWithBoundedTimeout(args.runner, args.timeoutMs, {
    parentSignal: args.parentSignal,
    now: args.now
  })
  if (!outcome.ok) {
    // Log only category & reason — never accounts, URLs, secrets, or paths.
    args.logWarn(`[restart-check] category=${args.source} unchecked (${outcome.reason})`)
    return {
      findings: [],
      uncheckedParts: [
        {
          source: args.source,
          reason: outcome.reason === 'error' ? 'read_failed' : 'timeout'
        }
      ]
    }
  }
  return outcome.value
}
