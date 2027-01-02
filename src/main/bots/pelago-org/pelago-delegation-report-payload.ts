// What a caller hands in as the result of its report, without the keys only the host may write.

/** Removes server-only delivery keys (`fullReportPath`, `codeDelivery`, `codeDeliveries`) from caller result payloads. */
export function stripServerOnlyReportResultKeys(
  payload: Record<string, unknown> | undefined
): Record<string, unknown> | undefined {
  if (
    !payload ||
    !('fullReportPath' in payload || 'codeDelivery' in payload || 'codeDeliveries' in payload)
  ) {
    return payload
  }
  const { fullReportPath: _a, codeDelivery: _b, codeDeliveries: _c, ...rest } = payload
  void _a
  void _b
  void _c
  return Object.keys(rest).length > 0 ? rest : undefined
}
