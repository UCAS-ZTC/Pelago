// One English table for automation run skip/failure reasons: main persists `error`, the renderer translates by code.
// Skip coalescing keys on exact `error` text, so wording changes here also split folded runs.
export const AUTOMATION_RUN_FAILURE_COPY = {
  noDispatchHost: 'No Orca window was available to launch the automation.',
  unevaluableSchedule: 'Orca could not evaluate this automation and skipped the occurrence.',
  noRunnableHost: 'This automation has no host to run on.',
  wslMoveInProgress:
    "This automation's project is moving to its WSL host, so Orca skipped this run. Runs resume when the move finishes.",
  wslMoveOwnedByHost:
    "This automation's project now runs on its WSL host, which runs this automation there. Orca no longer runs this local copy.",
  managedHostServer: 'Needs migration to {{host}}',
  missedGraceWindow: 'This run was past its missed-run grace window when Orca next checked.',
  targetMissing:
    'The automation host is no longer registered, so this automation has nowhere to run.',
  targetReplaced:
    'The automation host was removed and re-registered, so this automation must be re-adopted before it can run.',
  workspaceHostAmbiguous:
    'The automation workspace spans more than one host, so Orca cannot tell which one to run it on.',
  legacyTwinHosts:
    'This automation was saved before Orca tracked which host it runs on, and its project is on more than one host. Open the automation and pick the host it should run on.',
  targetUnavailable: 'Automation run target is no longer available.',
  remoteSchedulingUnavailable:
    'Remote-server automation scheduling is not available from this Orca client yet. Run this automation on the remote server or update Orca when durable remote scheduling is available.',
  projectSetupMissing: 'Project is not set up on the selected automation host anymore.',
  projectSetupNotReady: 'Project setup on the selected automation host is {{setupState}}.',
  targetSetupMismatch: 'Automation run target no longer matches the selected project host setup.',
  repoUnavailable: 'Repository for the selected automation host is no longer available.',
  repoDetached: 'Repository is no longer attached to the selected automation host.',
  projectPathChanged: 'Project path for the selected automation host has changed.',
  automationChanged: 'The automation changed before this run could launch.',
  destinationChanged: 'The automation destination changed before this run could launch.',
  hooksReviewBlocked:
    'The agent is waiting for someone to review new or changed hooks ("Hooks need review"). Open this run and trust them, or remove them. Scheduled runs keep going and succeed once nothing needs review.',
  agentNeverStarted: 'Automation agent never started after the prompt was submitted.',
  agentNoCompletion: 'Automation agent did not report completion.',
  agentInterrupted: 'The agent was interrupted before it finished this run.',
  watchTimedOut: 'Orca stopped watching this run after 6h without a completion signal.',
  runCancelled: 'Cancelled before Orca saw it finish.',
  stopped: 'It was stopped before it finished.',
  wslDistroStopped:
    'The WSL distro {{distro}} is stopped, so this scheduled run did not start it. Start the distro or use Run now; later runs go ahead while it runs.',
  botsOff: 'Bots are turned off in Settings, so Orca skipped this run.',
  botsOffByTeam: 'Bots are turned off by your team, so Orca skipped this run.',
  botMissing: 'The bot this automation runs as no longer exists.',
  botFolderMissing: "The bot's folder is no longer available.",
  botPaused: '{{bot}} is paused, so Orca skipped this run.',
  earlierRunQueued:
    'An earlier scheduled run was still waiting to start, so Orca skipped this one.',
  precheckDidNotExit: 'Precheck did not exit within {{seconds}} s.',
  newWorkspaceDidNotStart: 'The new workspace and its agent did not start within {{seconds}} s.',
  chatDidNotTakeRun: "The agent's chat did not take this run within {{seconds}} s.",
  terminalDidNotStart: "The agent's terminal did not start within {{seconds}} s.",
  overlapRunning: 'Skipped because the previous run is still running.',
  needsOwnerPausedToday:
    'Paused for the rest of today because an earlier run needs you: {{needs}}',
  botPausedToday:
    'Paused for the rest of today because you paused {{bot}}\'s other scheduled tasks today.',
  dailyCostCapReached:
    'Skipped because today\'s spend ({{spent}}) reached the daily limit ({{limit}}).',
  runCostCapExceeded:
    'Stopped because this run spent {{spent}}, over its per-run limit of {{limit}}.',
  runDurationCapExceeded:
    'Stopped because this run reached its {{minutes}}-minute duration limit.',
  guardStateUnavailable:
    'Skipped because Pelago could not check this task\u2019s pause status right now.',
  costLedgerUnavailable:
    'Skipped because Pelago could not check today\u2019s spending right now.',
  emergencyStop:
    'Paused because all automatic runs were stopped.',
  emergencyStopUnreadable:
    'Paused because Pelago could not confirm whether automatic runs are stopped.'
} as const

export type AutomationRunFailureCode = keyof typeof AUTOMATION_RUN_FAILURE_COPY

/** A launch step outlived its limit; `seconds` is that limit. */
export type AutomationLaunchStepTimeoutCode =
  | 'precheckDidNotExit'
  | 'newWorkspaceDidNotStart'
  | 'chatDidNotTakeRun'
  | 'terminalDidNotStart'

/** Optional wire/persisted fields next to the English `error`; absent on older hosts and records. */
export type AutomationRunFailureCodeFields = {
  errorCode?: string
  errorParams?: Record<string, string | number>
}

export type AutomationRunFailure = { error: string } & AutomationRunFailureCodeFields

export function automationRunFailure(
  errorCode: Exclude<
    AutomationRunFailureCode,
    | 'projectSetupNotReady'
    | 'wslDistroStopped'
    | 'managedHostServer'
    | 'botPaused'
    | 'needsOwnerPausedToday'
    | 'botPausedToday'
    | 'dailyCostCapReached'
    | 'runCostCapExceeded'
    | 'runDurationCapExceeded'
    | AutomationLaunchStepTimeoutCode
  >
): AutomationRunFailure
export function automationRunFailure(
  errorCode: 'projectSetupNotReady',
  params: { setupState: string }
): AutomationRunFailure
export function automationRunFailure(
  errorCode: 'wslDistroStopped',
  params: { distro: string }
): AutomationRunFailure
export function automationRunFailure(
  errorCode: 'managedHostServer',
  params: { host: string }
): AutomationRunFailure
export function automationRunFailure(
  errorCode: 'botPaused' | 'botPausedToday',
  params: { bot: string }
): AutomationRunFailure
export function automationRunFailure(
  errorCode: 'needsOwnerPausedToday',
  params: { needs: string }
): AutomationRunFailure
export function automationRunFailure(
  errorCode: 'dailyCostCapReached' | 'runCostCapExceeded',
  params: { spent: string; limit: string }
): AutomationRunFailure
export function automationRunFailure(
  errorCode: 'runDurationCapExceeded',
  params: { minutes: string }
): AutomationRunFailure
export function automationRunFailure(
  errorCode: AutomationLaunchStepTimeoutCode,
  params: { seconds: string }
): AutomationRunFailure
export function automationRunFailure(
  errorCode: AutomationRunFailureCode,
  params?: Record<string, string>
): AutomationRunFailure {
  const template: string = AUTOMATION_RUN_FAILURE_COPY[errorCode]
  return params
    ? {
        error: template.replace(/\{\{(\w+)\}\}/g, (match, key: string) => params[key] ?? match),
        errorCode,
        errorParams: params
      }
    : { error: template, errorCode }
}
