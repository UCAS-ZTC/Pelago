// Helper for the native `draft_email` collaboration tool in Pelago Direct.
import type { OrcaRuntimeService } from '../runtime/orca-runtime'

export async function draftCollabEmail(
  runtime: OrcaRuntimeService,
  input: {
    to: readonly string[]
    cc?: readonly string[]
    subject: string
    body: string
    inReplyTo?: string
    sourceEmailId?: string
    secrets?: readonly string[]
  }
): Promise<Record<string, unknown>> {
  const draft = await runtime.imBridge.extended.emailService.createDraft({
    to: input.to,
    ...(input.cc ? { cc: input.cc } : {}),
    subject: input.subject,
    body: input.body,
    ...(input.inReplyTo ? { inReplyTo: input.inReplyTo } : {}),
    ...(input.sourceEmailId ? { sourceEmailId: input.sourceEmailId } : {}),
    actor: 'ai',
    secrets: input.secrets
  })
  return {
    draftId: draft.id,
    status: draft.status,
    canAutoSend: draft.canAutoSend,
    to: draft.to,
    subject: draft.subject
  }
}
