// Flat 4-dialect-safe JSON Schemas for Pelago Direct native model-subtask inspection and cancel tools.
import type { ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'

export const PELAGO_DIRECT_MODEL_RUNS_TOOL: ModelFabricIrTool = {
  name: 'model_runs',
  description:
    'List your own model subtasks (running, completed, failed, canceled) or inspect one subtask by id to check progress and read its full result.',
  inputSchema: {
    type: 'object',
    properties: {
      id: {
        type: 'string',
        description: 'Optional subtask id (e.g. msub_...) or child session id to inspect in detail.'
      },
      status: {
        type: 'string',
        enum: ['running', 'completed', 'failed', 'timeout', 'canceled'],
        description: 'Optional status filter when listing subtasks.'
      },
      limit: {
        type: 'integer',
        description: 'Maximum number of recent subtasks to return (1-50, default 20).'
      }
    }
  }
}

export const PELAGO_DIRECT_MODEL_STOP_TOOL: ModelFabricIrTool = {
  name: 'model_stop',
  description: 'Cancel one of your own running async model subtasks by id.',
  inputSchema: {
    type: 'object',
    properties: {
      id: {
        type: 'string',
        description: 'The subtask id (e.g. msub_...) or child session id to stop.'
      }
    },
    required: ['id']
  }
}

export const PELAGO_DIRECT_MODEL_SUBRUN_TOOLS: readonly ModelFabricIrTool[] = [
  PELAGO_DIRECT_MODEL_RUNS_TOOL,
  PELAGO_DIRECT_MODEL_STOP_TOOL
]
