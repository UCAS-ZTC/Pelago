// Plain-language localized description of what check will be skipped for `skip_step` approval sheets.
import type { Translate } from '@/i18n/use-translate'

export function describeSkipStepEffect(
  payload: Record<string, unknown> | null,
  t: Translate
): string | null {
  if (payload?.kind !== 'matter_request' || payload.boundary !== 'skip_step') {
    return null
  }
  const targetKind = typeof payload.targetKind === 'string' ? payload.targetKind : ''
  const gateKind = typeof payload.gateKind === 'string' ? payload.gateKind : ''
  if (targetKind === 'pipeline_gate' && gateKind === 'human_approval') {
    return t(
      'ztc.org.approvalEffect.skip_step_human_approval',
      'Approving skips the manual review checkpoint in this workflow before continuing. Valid for this run only.'
    )
  }
  if (targetKind === 'pipeline_gate' && gateKind === 'grounding') {
    return t(
      'ztc.org.approvalEffect.skip_step_pipeline_grounding',
      'Approving skips the fact and source verification check in this workflow; unverified numbers or claims will not be blocked. Valid for this run only.'
    )
  }
  if (targetKind === 'pipeline_gate') {
    return t(
      'ztc.org.approvalEffect.skip_step_pipeline_gate',
      'Approving skips this automatic quality check in the workflow; output moves forward without passing it. Valid for this run only.'
    )
  }
  if (targetKind === 'pipeline_must_use_tools') {
    return t(
      'ztc.org.approvalEffect.skip_step_pipeline_must_use_tools',
      'Approving skips checking that the required tool was actually called in this step. Valid for this run only.'
    )
  }
  if (targetKind === 'presentation_grounding') {
    return t(
      'ztc.org.approvalEffect.skip_step_presentation_grounding',
      'Approving skips the fact and citation check before generating the presentation; numbers and claims will not be verified against source files. Valid for this task only.'
    )
  }
  if (targetKind === 'delegation_review') {
    return t(
      'ztc.org.approvalEffect.skip_step_delegation_review',
      'Approving skips superior review; the submitted result will be marked accepted directly without an extra check. Valid for this task only.'
    )
  }
  return null
}

/** Plain-language approval-sheet effect for stopping or resuming global automatic runs. */
export function describeEmergencyStopEffect(
  action: string,
  payload: Record<string, unknown> | null,
  t: Translate
): string | null {
  if (action === 'automation.emergency_stop') {
    return payload?.stopRunning === false
      ? t(
          'automations.emergencyStop.proposalEffectStopKeepRunning',
          'Stops all new scheduled tasks, event triggers, and automatic workflows. Automatic runs already in progress will finish.'
        )
      : t(
          'automations.emergencyStop.proposalEffectStopAll',
          'Stops all scheduled tasks, event triggers, and automatic workflows, and stops automatic runs currently in progress.'
        )
  }
  if (action !== 'automation.emergency_resume') {
    return null
  }
  const heldCount = typeof payload?.heldCount === 'number' ? payload.heldCount : 0
  const mode = payload?.resumeHeldMode
  if (heldCount > 0 && mode === 'sequential') {
    return t(
      'automations.emergencyStop.proposalEffectResumeCatchUp',
      'Resumes automatic runs and catches up {{count}} held items one by one. Repeating schedules will not catch up missed runs.',
      { count: heldCount }
    )
  }
  if (heldCount > 0 && mode === 'discard') {
    return t(
      'automations.emergencyStop.proposalEffectResumeDiscard',
      'Resumes automatic runs and skips {{count}} held items. Repeating schedules will not catch up missed runs.',
      { count: heldCount }
    )
  }
  return t(
    'automations.emergencyStop.proposalEffectResumePlain',
    'Resumes automatic runs. Repeating schedules will wait for their next normal time and will not catch up missed runs.'
  )
}
