// Automation RPC methods routed to the execution host for paired mobile clients.
export const AUTOMATION_MOBILE_EXECUTION_HOST_METHODS = [
  'automation.list',
  'automation.show',
  'automation.create',
  'automation.update',
  'automation.delete',
  'automation.runNow',
  'automation.runs',
  'automation.unifiedRuns.list',
  'automation.unifiedRuns.briefingRecent',
  'automation.emergencyStop.get',
  'automation.emergencyStop.set',
  'automation.needsOwner.resolve',
  'automation.needsOwner.pauseBotToday'
] as const
