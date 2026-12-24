// Structural AST inspection and validation guards for Pelago SOP Pipelines (0-dependency pure functions).
import { hasForbiddenJsonKey } from '../ztc-events/ztc-json-path-evaluator'
import {
  PELAGO_MAX_AST_NESTING,
  PELAGO_MAX_AST_NODES,
  PELAGO_MAX_LOOP_ITERATIONS,
  PELAGO_MAX_PARALLEL_BRANCHES,
  type PelagoPipelineNode,
  type PelagoPipelineSequenceNode
} from './pelago-pipeline-contract'

function walkPipelineNodes(
  node: PelagoPipelineNode,
  visit: (current: PelagoPipelineNode, depth: number) => void,
  depth = 0
): void {
  visit(node, depth)
  if (node.kind === 'sequence') {
    for (const child of node.steps) {
      walkPipelineNodes(child, visit, depth + 1)
    }
    return
  }
  if (node.kind === 'parallel') {
    for (const branch of node.branches) {
      walkPipelineNodes(branch, visit, depth + 1)
    }
    return
  }
  if (node.kind === 'loop') {
    for (const child of node.body) {
      walkPipelineNodes(child, visit, depth + 1)
    }
    return
  }
  if (node.kind === 'branch') {
    for (const child of node.thenSteps) {
      walkPipelineNodes(child, visit, depth + 1)
    }
    for (const child of node.elseSteps ?? []) {
      walkPipelineNodes(child, visit, depth + 1)
    }
  }
}

export type PelagoPipelineShellGatePreview = {
  nodeId: string
  title: string
  command: string
  cwd?: string
}

/** Collects every local shell gate command and optional cwd verbatim across the AST. */
export function collectPipelineShellGates(
  root: PelagoPipelineNode,
  defaultState?: Record<string, unknown>
): PelagoPipelineShellGatePreview[] {
  const gates: PelagoPipelineShellGatePreview[] = []
  walkPipelineNodes(root, (node) => {
    if (node.kind === 'gate_step' && node.gate.kind === 'shell') {
      let commandPreview = node.gate.command
      if (node.gate.commandMode === 'auto_test') {
        const key = node.gate.commandOverrideInputKey?.trim() || 'testCommand'
        const defaultOverride =
          defaultState && typeof defaultState[key] === 'string' ? defaultState[key].trim() : ''
        commandPreview =
          defaultOverride && defaultOverride.toLowerCase() !== 'auto'
            ? `[auto_test override:${key}] ${defaultOverride}`
            : `[auto_test] ${node.gate.command}`
      }
      gates.push({
        nodeId: node.id,
        title: node.title,
        command: commandPreview,
        ...(node.gate.cwd ? { cwd: node.gate.cwd } : {})
      })
    }
  })
  return gates
}

/** Returns true if any gate step in the pipeline executes shell commands. */
export function pipelineContainsShellGate(root: PelagoPipelineNode): boolean {
  return collectPipelineShellGates(root).length > 0
}

/** Returns true if any step in the pipeline triggers an IM notification sink. */
export function pipelineContainsImSink(root: PelagoPipelineNode): boolean {
  let found = false
  walkPipelineNodes(root, (node) => {
    if (
      (node.kind === 'agent_step' || node.kind === 'remote_agent_step') &&
      node.sinks?.some((sink) => sink.kind === 'notify_im')
    ) {
      found = true
    }
  })
  return found
}

/** Returns true if any step writes output files into the workspace via a `write_file` sink. */
export function pipelineContainsWriteFileSink(root: PelagoPipelineNode): boolean {
  let found = false
  walkPipelineNodes(root, (node) => {
    if (
      (node.kind === 'agent_step' || node.kind === 'remote_agent_step') &&
      node.sinks?.some((sink) => sink.kind === 'write_file')
    ) {
      found = true
    }
  })
  return found
}

/** Returns true if any step writes to global shared cards or global Shared Brain memory. */
export function pipelineContainsSharedSink(root: PelagoPipelineNode): boolean {
  let found = false
  walkPipelineNodes(root, (node) => {
    if ((node.kind !== 'agent_step' && node.kind !== 'remote_agent_step') || !node.sinks) {
      return
    }
    for (const sink of node.sinks) {
      if (
        (sink.kind === 'upsert_card' || sink.kind === 'patch_card') &&
        (sink.shared || !sink.ownerBotId)
      ) {
        found = true
      }
      if (sink.kind === 'append_memory' && sink.scope !== 'bot') {
        found = true
      }
      if (sink.kind === 'write_file') {
        found = true
      }
    }
  })
  return found
}

/** Collects every distinct external A2A `peerId` referenced by `remote_agent_step` nodes. */
export function collectPipelineRemotePeerIds(root: PelagoPipelineNode): string[] {
  const ids = new Set<string>()
  walkPipelineNodes(root, (node) => {
    if (node.kind === 'remote_agent_step' && node.peerId.trim()) {
      ids.add(node.peerId.trim())
    }
  })
  return [...ids]
}

/** Returns true if any node dispatches work to an external A2A remote agent peer. */
export function pipelineContainsRemoteAgent(root: PelagoPipelineNode): boolean {
  return collectPipelineRemotePeerIds(root).length > 0
}

/** Collects every distinct botTarget, escalateBotTarget, and sink bot owner referenced anywhere in the AST. */
export function collectPipelineBotTargets(root: PelagoPipelineNode): string[] {
  const targets = new Set<string>()
  walkPipelineNodes(root, (node) => {
    if (node.kind === 'agent_step' || node.kind === 'remote_agent_step') {
      if (node.kind === 'agent_step' && node.botTarget.trim()) {
        targets.add(node.botTarget.trim())
      }
      for (const sink of node.sinks ?? []) {
        if (
          (sink.kind === 'upsert_card' || sink.kind === 'patch_card') &&
          sink.ownerBotId?.trim()
        ) {
          targets.add(sink.ownerBotId.trim())
        }
        if (sink.kind === 'append_memory' && sink.botId?.trim()) {
          targets.add(sink.botId.trim())
        }
      }
    }
    if (node.kind === 'loop' && node.escalateBotTarget?.trim()) {
      targets.add(node.escalateBotTarget.trim())
    }
  })
  return [...targets]
}

/** Collects every distinct child `pipelineId` referenced by `subpipeline` nodes in the AST. */
export function collectPipelineSubpipelineIds(root: PelagoPipelineNode): string[] {
  const ids = new Set<string>()
  walkPipelineNodes(root, (node) => {
    if (node.kind === 'subpipeline' && node.pipelineId.trim()) {
      ids.add(node.pipelineId.trim())
    }
  })
  return [...ids]
}

/** Returns true if any node in the pipeline invokes a subpipeline. */
export function pipelineContainsSubpipeline(root: PelagoPipelineNode): boolean {
  return collectPipelineSubpipelineIds(root).length > 0
}

/** Counts executable steps/gates/groups inside a pipeline AST. */
export function countPipelineNodes(root: PelagoPipelineNode): number {
  let count = 0
  walkPipelineNodes(root, () => {
    count += 1
  })
  return count
}

/** Validates AST limits, unique node IDs, nesting depth, parallel fan-out, and loop caps. Returns an error string or null. */
export function validatePipelineAstStructure(
  root: PelagoPipelineSequenceNode,
  defaultState?: Record<string, unknown>,
  selfPipelineId?: string,
  options?: { allowUnboundMemorySinks?: boolean }
): string | null {
  if (hasForbiddenJsonKey(root)) { return 'Pipeline AST contains forbidden prototype keys.' }
  if (defaultState && hasForbiddenJsonKey(defaultState)) { return 'Pipeline defaultState contains forbidden keys.' }
  if (root.steps.length === 0) { return 'Pipeline must define at least one step.' }
  const seenIds = new Set<string>()
  let totalNodes = 0
  let error: string | null = null

  walkPipelineNodes(root, (node, depth) => {
    if (error) { return }
    totalNodes += 1
    if (totalNodes > PELAGO_MAX_AST_NODES) {
      error = `Pipeline exceeds maximum node limit (${PELAGO_MAX_AST_NODES}).`
      return
    }
    if (depth > PELAGO_MAX_AST_NESTING) {
      error = `Pipeline nesting exceeds maximum depth (${PELAGO_MAX_AST_NESTING}).`
      return
    }
    const id = node.id.trim()
    if (!id) {
      error = 'Every pipeline node must have a non-empty id.'
      return
    }
    if (id === '__proto__' || id === 'constructor' || id === 'prototype' || id in Object.prototype) {
      error = `Forbidden pipeline node id "${id}".`
      return
    }
    if (seenIds.has(id)) {
      error = `Duplicate pipeline node id "${id}".`
      return
    }
    seenIds.add(id)
    if (node.kind === 'parallel') {
      if (node.branches.length === 0) {
        error = `Parallel node "${id}" must contain at least one branch.`
        return
      }
      if (node.branches.length > PELAGO_MAX_PARALLEL_BRANCHES) {
        error = `Parallel node "${id}" exceeds maximum branch count (${PELAGO_MAX_PARALLEL_BRANCHES}).`
        return
      }
    }
    if (node.kind === 'loop') {
      if (node.body.length === 0) {
        error = `Loop node "${id}" must contain at least one body step.`
        return
      }
      if (!Number.isInteger(node.maxIterations) || node.maxIterations < 1 || node.maxIterations > PELAGO_MAX_LOOP_ITERATIONS) {
        error = `Loop node "${id}" maxIterations must be between 1 and ${PELAGO_MAX_LOOP_ITERATIONS}.`
        return
      }
    }
    if (node.kind === 'branch' && node.thenSteps.length === 0) {
      error = `Branch node "${id}" must contain at least one thenSteps entry.`
      return
    }
    if (node.kind === 'subpipeline') {
      const targetId = node.pipelineId.trim()
      if (!targetId) {
        error = `Subpipeline node "${id}" requires a non-empty pipelineId.`
        return
      }
      if (selfPipelineId && targetId === selfPipelineId) {
        error = `Subpipeline node "${id}" cannot recursively invoke itself ("${selfPipelineId}").`
        return
      }
    }
    if (node.kind === 'gate_step' && node.gate.kind === 'grounding') {
      const rate = node.gate.minGroundingRate
      if (rate !== undefined && (rate < 0 || rate > 1)) {
        error = `Grounding gate "${id}" minGroundingRate must be between 0 and 1.`
      }
    }
    if (!options?.allowUnboundMemorySinks && (node.kind === 'agent_step' || node.kind === 'remote_agent_step') && node.sinks) {
      for (const sink of node.sinks) {
        if (sink.kind === 'append_memory') {
          if (sink.scope === 'department' && !sink.departmentId?.trim()) {
            error = `Step "${id}" department memory sink requires a departmentId.`
            return
          }
          if (sink.scope === 'bot' && !sink.botId?.trim()) {
            error = `Step "${id}" bot memory sink requires a botId.`
            return
          }
        }
      }
    }
  })

  return error
}
