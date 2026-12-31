import {
  SSH_CONFIG_HOST_RESULT_LIMIT,
  type SshConfigHostListResult,
  type SshConfigHostSummary
} from '../../../../../../shared/remote-runtime/ssh/ssh-types'

/** Normalizes both current object responses and legacy preload arrays with strict field validation. */
export function normalizeSshConfigHostListResult(value: unknown): SshConfigHostListResult | null {
  if (Array.isArray(value)) {
    const hosts = value.slice(0, SSH_CONFIG_HOST_RESULT_LIMIT) as SshConfigHostSummary[]
    return {
      hosts,
      totalHostCount: value.length,
      newHostCount: value.filter(
        (host): host is SshConfigHostSummary =>
          typeof host === 'object' && host !== null && host.alreadyInOrca === false
      ).length,
      matchCount: value.length,
      hasMore: value.length > hosts.length
    }
  }
  if (!value || typeof value !== 'object') {
    return null
  }
  const result = value as Partial<SshConfigHostListResult>
  return Array.isArray(result.hosts) &&
    typeof result.totalHostCount === 'number' &&
    typeof result.newHostCount === 'number' &&
    typeof result.matchCount === 'number' &&
    typeof result.hasMore === 'boolean'
    ? (result as SshConfigHostListResult)
    : null
}
