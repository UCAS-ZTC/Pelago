// Builds Orca automation update & create payloads from the editor draft and current state.
import type {
  Automation,
  AutomationCreateInput,
  AutomationPrecheck,
  AutomationUpdateInput
} from '../../../../../shared/automations/automation-definition'
import type { SetupDecision } from '../../../../../shared/worktree/create-types'
import { automationCopyLaunchSetup } from './automation-launch-surface'
import {
  buildAutomationLimitsCreateFields,
  buildAutomationLimitsUpdateFields
} from './automation-limits-draft'
import type { AutomationDraft } from './AutomationEditorDialog'

export function buildOrcaAutomationSavePayloads(input: {
  draft: AutomationDraft
  currentAutomation: Automation | null
  edited: (key: keyof AutomationDraft) => boolean
  targetEdited: boolean
  scheduleEdited: boolean
  rrule: string
  missedRunGraceMinutes: number
  precheck: AutomationPrecheck | null
  launchSetup: Partial<AutomationCreateInput>
  runContext: Automation['runContext']
  setupDecision: SetupDecision | undefined
  trust: { decision: 'run' | 'skip' } | null
  setupTrustHash: string | undefined
  timezone: string
  now: number
}): { updates: AutomationUpdateInput; createInput: AutomationCreateInput } {
  const {
    draft,
    currentAutomation,
    edited,
    targetEdited,
    scheduleEdited,
    rrule,
    missedRunGraceMinutes,
    precheck,
    launchSetup,
    runContext,
    setupDecision,
    trust,
    setupTrustHash,
    timezone,
    now
  } = input
  const updates: AutomationUpdateInput = {
    ...(edited('name') ? { name: draft.name } : {}),
    ...(edited('prompt') ? { prompt: draft.prompt } : {}),
    ...(edited('precheckCommand') || edited('precheckTimeoutSeconds') ? { precheck } : {}),
    ...(edited('agentId') ? { agentId: draft.agentId } : {}),
    ...(!currentAutomation ||
    draft.launchSetupPatch ||
    edited('surface') ||
    edited('extraAgentArgs')
      ? launchSetup
      : {}),
    ...(targetEdited
      ? {
          runContext,
          projectId: draft.projectId,
          workspaceMode: draft.workspaceMode,
          workspaceId: draft.workspaceId
        }
      : {}),
    ...(edited('baseBranch') ? { baseBranch: draft.baseBranch.trim() || null } : {}),
    ...(trust || edited('setupDecision') || setupDecision !== currentAutomation?.setupDecision
      ? { setupDecision }
      : {}),
    ...(setupTrustHash ? { setupTrustHash } : {}),
    ...(edited('reuseSession') || edited('workspaceMode')
      ? { reuseSession: draft.workspaceMode === 'existing' && draft.reuseSession }
      : {}),
    ...(edited('missedRunGraceMinutes') ? { missedRunGraceMinutes } : {}),
    ...buildAutomationLimitsUpdateFields(draft, currentAutomation)
  }
  if (!currentAutomation || (scheduleEdited && currentAutomation.rrule !== rrule)) {
    updates.rrule = rrule
    updates.dtstart = now
  }
  const { trial: _ignoredTrial, ...createCompatibleUpdates } = updates
  const createInput: AutomationCreateInput = automationCopyLaunchSetup(currentAutomation, updates, {
    name: currentAutomation ? currentAutomation.name : draft.name,
    prompt: currentAutomation ? currentAutomation.prompt : draft.prompt,
    precheck: currentAutomation ? currentAutomation.precheck : precheck,
    agentId: currentAutomation ? currentAutomation.agentId : draft.agentId,
    ...launchSetup,
    runContext: currentAutomation ? currentAutomation.runContext : runContext,
    projectId: currentAutomation ? currentAutomation.projectId : draft.projectId,
    workspaceMode: currentAutomation ? currentAutomation.workspaceMode : draft.workspaceMode,
    workspaceId: currentAutomation ? currentAutomation.workspaceId : draft.workspaceId,
    baseBranch: currentAutomation ? currentAutomation.baseBranch : draft.baseBranch.trim() || null,
    setupDecision: currentAutomation ? currentAutomation.setupDecision : setupDecision,
    setupTrustHash: 'setupDecision' in updates ? setupTrustHash : currentAutomation?.setupTrustHash,
    reuseSession: currentAutomation
      ? currentAutomation.reuseSession
      : draft.workspaceMode === 'existing' && draft.reuseSession,
    timezone,
    rrule: currentAutomation ? currentAutomation.rrule : rrule,
    dtstart: currentAutomation ? currentAutomation.dtstart : (updates.dtstart ?? now),
    missedRunGraceMinutes: currentAutomation
      ? currentAutomation.missedRunGraceMinutes
      : missedRunGraceMinutes,
    ...buildAutomationLimitsCreateFields(draft),
    ...createCompatibleUpdates
  })
  return { updates, createInput }
}
