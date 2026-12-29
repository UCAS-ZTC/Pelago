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
