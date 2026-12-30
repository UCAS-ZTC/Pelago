// Flat 4-dialect-safe JSON schemas for delegation_ask, delegation_answer, and delegation_progress.
import type { ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'

export const PELAGO_DIRECT_QUESTION_TOOL_NAMES = [
  'delegation_ask',
  'delegation_answer',
  'delegation_progress'
] as const

export type PelagoDirectQuestionToolName = (typeof PELAGO_DIRECT_QUESTION_TOOL_NAMES)[number]

export const PELAGO_DIRECT_QUESTION_TOOLS: readonly ModelFabricIrTool[] = [
  {
    name: 'delegation_ask',
    description:
      'Ask whoever assigned your active task or workflow step a clarifying question (task stays in progress while waiting; finish unaffected parts first, then pause). Can also forward an open question upward via `question_id`, or ask a follow-up on a task you issued via `delegation_id`.',
    inputSchema: {
      type: 'object',
      properties: {
        question: {
          type: 'string',
          description: 'One clear sentence describing what you need clarified.'
        },
        options: {
          type: 'array',
          description: 'Optional short choices (up to 6) to make answering faster.',
          items: { type: 'string' }
        },
        delegation_id: {
          type: 'string',
          description:
            'Optional delegation ID (`D-...`). Omit for your active task/workflow step, or pass a task you issued to check in without interrupting it.'
        },
        question_id: {
          type: 'string',
          description:
            'Optional open question ID (`Q-...`) currently waiting on you, to pass it upward to your own delegator.'
        }
      },
      required: ['question']
    }
  },
  {
    name: 'delegation_answer',
    description:
      'Answer an open delegation or workflow question (`Q-...`) so the waiting employee continues in the same chat. Needs no approval.',
    inputSchema: {
      type: 'object',
      properties: {
        question_id: {
          type: 'string',
          description: 'Question ID (`Q-...`) to answer.'
        },
        text: {
          type: 'string',
          description: 'Your clear answer or chosen option.'
        }
      },
      required: ['question_id', 'text']
    }
  },
  {
    name: 'delegation_progress',
    description:
      'Write a short one-sentence status update of what you are doing right now on your active task. Wakes nobody; never invent percentages.',
    inputSchema: {
      type: 'object',
      properties: {
        note: {
          type: 'string',
          description: 'One plain sentence describing your real current activity (<= 280 chars).'
        },
        delegation_id: {
          type: 'string',
          description: 'Optional delegation ID (`D-...`); defaults to the active task in this session.'
        }
      },
      required: ['note']
    }
  }
]
