// Canonical 4-dialect IR tool schema for Safe De-Toxified PTC (`run_batch_script`).
import type { ModelFabricIrTool } from '../../model-fabric/model-fabric-ir-types'
import {
  PTC_DEFAULT_MAX_SUB_CALLS,
  PTC_DEFAULT_TIMEOUT_MS,
  PTC_MAX_SUB_CALLS,
  PTC_MAX_TIMEOUT_MS,
  PTC_TOOL_NAME
} from './pelago-direct-ptc-types'

export const PELAGO_DIRECT_PTC_TOOL: ModelFabricIrTool = {
  name: PTC_TOOL_NAME,
  description:
    'Run a small sandboxed JS orchestration script inside an isolated Worker/VM (no require, process, fs, net, fetch, or sh) that batches multiple authorized workspace/research tool calls via `await pelagoTool(name, args)` and returns a compact aggregated result. Every `pelagoTool()` sub-call goes through full Pelago Direct governance policy, approval gates, path sandboxing, and DLP scrubbing.',
  inputSchema: {
    type: 'object',
    properties: {
      script: {
        type: 'string',
        description:
          'Async JS function body using `await pelagoTool(name, args)` and optional `log(...)`, returning a JSON-serializable summary.'
      },
      timeout_ms: {
        type: 'integer',
        description: `Hard execution timeout in ms (default ${PTC_DEFAULT_TIMEOUT_MS}, max ${PTC_MAX_TIMEOUT_MS}).`
      },
      max_calls: {
        type: 'integer',
        description: `Maximum number of pelagoTool() sub-calls permitted (default ${PTC_DEFAULT_MAX_SUB_CALLS}, max ${PTC_MAX_SUB_CALLS}).`
      }
    },
    required: ['script']
  }
}
