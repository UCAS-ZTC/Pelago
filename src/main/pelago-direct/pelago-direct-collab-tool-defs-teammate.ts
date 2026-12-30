// Flat 4-dialect-safe JSON schemas for native in-process peer messaging (`teammate_send`, `teammate_reply`).
import type { ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'

export const PELAGO_DIRECT_TEAMMATE_TOOLS: readonly ModelFabricIrTool[] = [
  {
    name: 'teammate_send',
    description:
      'Ask a peer or cross-department colleague (`question` or peer `handoff`) in-process; assign work to subordinates with `delegation_dispatch` instead (a subordinate `handoff` without `new_chat` is automatically tracked as a formal delegation). Never use run_shell with `pelago orchestration send`.',
    inputSchema: {
      type: 'object',
      properties: {
        to_bot: { type: 'string', description: 'Target colleague name or ID.' },
        kind: {
          type: 'string',
          enum: ['question', 'handoff'],
          description: 'Request type: `question` or `handoff`.'
        },
        subject: { type: 'string', description: 'Optional concise subject line (<= 140 chars).' },
        body: { type: 'string', description: 'Clear question or handoff message body.' },
        new_chat: {
          type: 'boolean',
          description: 'Start a dedicated new chat on the target colleague (default false).'
        }
      },
      required: ['to_bot', 'kind', 'body']
    }
  },
  {
    name: 'teammate_reply',
    description:
      'Reply directly in-process to an incoming teammate orchestration message by its message_id (`msg_...`). Always use this native tool to answer peer questions or handoffs — NEVER use run_shell with `orchestration reply`.',
    inputSchema: {
      type: 'object',
      properties: {
        message_id: {
          type: 'string',
          description: 'The exact orchestration message id (e.g. msg_...) to reply to.'
        },
        body: {
          type: 'string',
          description: 'Concise reply body for the requesting teammate.'
        }
      },
      required: ['message_id', 'body']
    }
  }
]
