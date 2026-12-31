// The part of a request's judgement that says what one yes may cover, asked for without the owner's five kinds.
import { classifyApprovalBoundary } from './pelago-direct-approval-boundary'
import { inspectScriptsForSheet } from './pelago-direct-script-sheet'

export const matterScopeForRequest = (
  input: Omit<Parameters<typeof classifyApprovalBoundary>[0], 'governancePolicy'>
) =>
  classifyApprovalBoundary({
    inspectCommandScripts: inspectScriptsForSheet,
    ...input,
    governancePolicy: 'autonomous'
  }).matterScope
