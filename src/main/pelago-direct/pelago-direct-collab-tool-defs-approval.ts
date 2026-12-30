// Flat 4-dialect-safe JSON Schema of the tool a manager answers an employee's request with.
import type { ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'

export const PELAGO_DIRECT_APPROVAL_TOOL: ModelFabricIrTool = {
  name: 'approval_decide',
  description:
    'Answer an approval request of an employee below you that Pelago sent you ([Pelago Approval Request]). You can approve or reject it, or pass it up.',
  inputSchema: {
    type: 'object',
    properties: {
      proposal_id: { type: 'string', description: 'The request ID (`P-...`) in the message.' },
      decision: {
        type: 'string',
        enum: ['approve', 'reject', 'pass_up'],
        description: '`pass_up` gives it to your own manager, or to the owner.'
      },
      keep: {
        type: 'array',
        items: { type: 'integer' },
        description: 'Only for notes: the numbers of the notes to keep. Leave it out to keep all.'
      },
      whole_task: {
        type: 'boolean',
        description:
          'Only for work: also approve later ordinary steps of the same task, so the employee need not ask again.'
      },
      note: {
        type: 'string',
        description: 'Your reason. Needed when you reject; the employee reads it.'
      }
    },
    required: ['proposal_id', 'decision']
  }
}

export const PELAGO_DIRECT_APPROVAL_REQUEST_TOOL: ModelFabricIrTool = {
  name: 'approval_request',
  description:
    'Ask your manager (or the owner) for a one-task exception: either to skip a blocking workflow/grounding/review step (`skip-step`) or to use an outside tool/service/server blocked by your permissions (`use-tool`). Never use this for hard safety boundaries (reading secrets, bypassing DLP/sandbox, changing governance mode, or non-owner triggers).',
  inputSchema: {
    type: 'object',
    properties: {
      kind: {
        type: 'string',
        enum: ['skip-step', 'use-tool'],
        description: '`skip-step` asks to skip a blocking step/gate on this task; `use-tool` asks to use a blocked tool, saved service, server, MCP server, or partner team for this task.'
      },
      what: {
        type: 'string',
        description: 'Exact name or ID of the blocking step/gate or blocked tool/service/server.'
      },
      why: {
        type: 'string',
        description: 'Brief explanation of why this task needs the exception.'
      }
    },
    required: ['kind', 'what', 'why']
  }
}

export const PELAGO_DIRECT_APPROVAL_TOOLS: readonly ModelFabricIrTool[] = [
  PELAGO_DIRECT_APPROVAL_TOOL,
  PELAGO_DIRECT_APPROVAL_REQUEST_TOOL
]
