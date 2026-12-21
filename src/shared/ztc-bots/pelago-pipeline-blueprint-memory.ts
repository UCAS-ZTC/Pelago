// Pure AST helpers for stripping, detecting, and rebinding host-local append_memory sinks in SOP blueprints.
import {
  collectPipelineShellGates,
  collectPipelineSubpipelineIds,
  type PelagoPipelineShellGatePreview
} from './pelago-pipeline-ast-checks'
import {
  PELAGO_MAX_AST_NESTING,
  PELAGO_MAX_PIPELINE_DEPTH,
  type PelagoPipelineDefinition,
  type PelagoPipelineNode,
  type PelagoPipelineSequenceNode,
  type PelagoPipelineStepSink
} from './pelago-pipeline-contract'

export type PelagoBlueprintParseErrorCode =
  | 'too_large'
  | 'invalid_json'
  | 'not_object'
  | 'forbidden_keys'
  | 'schema_invalid'
  | 'redaction_invalid'
  | 'ast_invalid'

export type PelagoBlueprintUnboundMemorySink = {
  key: string
  nodeId: string
  nodeTitle: string
  sinkIndex: number
  scope: 'department' | 'bot'
  factPreview: string
}

export type PelagoBlueprintMemorySinkBinding =
  | { scope: 'shared' }
  | { scope: 'department'; departmentId: string }
  | { scope: 'bot'; botId: string }

export function stripHostLocalSinkIds(sink: PelagoPipelineStepSink): PelagoPipelineStepSink {
  if (sink.kind === 'upsert_card' || sink.kind === 'patch_card') {
    const { ownerBotId: _ignored, ...rest } = sink
    return rest
  }
  if (sink.kind === 'append_memory') {
    const { botId: _ignoredBot, departmentId: _ignoredDept, ...rest } = sink
    return rest
  }
  return sink
}

function stripHostLocalPath(value: string | undefined): string | undefined {
  if (!value?.trim()) {
    return value
  }
  const t = value.trim()
  // Strip static host-local absolute paths (Windows drive, UNC, POSIX root) while keeping `{{...}}` templates portable.
  if (t.includes('{{')) {
    return value
  }
  if (/^(?:[A-Za-z]:[\\/]|\\\\|\/)/.test(t)) {
    return undefined
  }
  return value
}

export function sanitizeNodeHostRefs<T extends PelagoPipelineNode>(node: T): T {
  if (node.kind === 'agent_step') {
    const nextExtract = node.extractConfig
      ? { ...node.extractConfig, filePathTemplate: stripHostLocalPath(node.extractConfig.filePathTemplate) }
      : undefined
    return {
      ...node,
      ...(nextExtract ? { extractConfig: nextExtract } : {}),
      ...(node.sinks?.length ? { sinks: node.sinks.map(stripHostLocalSinkIds) } : {})
    }
  }
  if (node.kind === 'remote_agent_step') {
    return {
      ...node,
      ...(node.verifyAgainstSourcePathTemplate !== undefined
        ? { verifyAgainstSourcePathTemplate: stripHostLocalPath(node.verifyAgainstSourcePathTemplate) }
        : {}),
      ...(node.sinks?.length ? { sinks: node.sinks.map(stripHostLocalSinkIds) } : {})
    }
  }
  if (node.kind === 'gate_step' && node.gate.kind === 'shell' && node.gate.cwd) {
    const safeCwd = stripHostLocalPath(node.gate.cwd)
    return { ...node, gate: { ...node.gate, cwd: safeCwd } }
  }
  if (node.kind === 'sequence') {
    return { ...node, steps: node.steps.map(sanitizeNodeHostRefs) }
  }
  if (node.kind === 'parallel') {
    return { ...node, branches: node.branches.map(sanitizeNodeHostRefs) }
  }
  if (node.kind === 'loop') {
    return { ...node, body: node.body.map(sanitizeNodeHostRefs) }
  }
  if (node.kind === 'branch') {
    return {
      ...node,
      thenSteps: node.thenSteps.map(sanitizeNodeHostRefs),
      ...(node.elseSteps ? { elseSteps: node.elseSteps.map(sanitizeNodeHostRefs) } : {})
    }
  }
  return node
}

export function collectUnboundMemorySinks(
  rootNode: PelagoPipelineNode
): PelagoBlueprintUnboundMemorySink[] {
  const out: PelagoBlueprintUnboundMemorySink[] = []
  const walk = (node: PelagoPipelineNode, depth: number): void => {
    if (depth > PELAGO_MAX_AST_NESTING) {
      return
    }
    if (node.kind === 'agent_step' || node.kind === 'remote_agent_step') {
      const sinks = node.sinks ?? []
      sinks.forEach((sink, sinkIndex) => {
        if (sink.kind !== 'append_memory') {
          return
        }
        const missingDept = sink.scope === 'department' && !sink.departmentId?.trim()
        const missingBot = sink.scope === 'bot' && !sink.botId?.trim()
        if (!missingDept && !missingBot) {
          return
        }
        out.push({
          key: `${node.id}:${sinkIndex}`,
          nodeId: node.id,
          nodeTitle: node.title,
          sinkIndex,
          scope: sink.scope === 'department' ? 'department' : 'bot',
          factPreview: sink.factTemplate.slice(0, 80)
        })
      })
      return
    }
    if (node.kind === 'sequence') {
      node.steps.forEach((s) => walk(s, depth + 1))
    } else if (node.kind === 'parallel') {
      node.branches.forEach((b) => walk(b, depth + 1))
    } else if (node.kind === 'loop') {
      node.body.forEach((b) => walk(b, depth + 1))
    } else if (node.kind === 'branch') {
      node.thenSteps.forEach((s) => walk(s, depth + 1))
      node.elseSteps?.forEach((s) => walk(s, depth + 1))
    }
  }
  walk(rootNode, 0)
  return out
}

function rebindSink(
  nodeId: string,
  sinkIndex: number,
  sink: PelagoPipelineStepSink,
  bindings: Readonly<Record<string, PelagoBlueprintMemorySinkBinding>>,
  fallbackToShared: boolean
): PelagoPipelineStepSink {
  if (sink.kind !== 'append_memory') {
    return sink
  }
  const missingDept = sink.scope === 'department' && !sink.departmentId?.trim()
  const missingBot = sink.scope === 'bot' && !sink.botId?.trim()
  if (!missingDept && !missingBot) {
    return sink
  }
  const binding = bindings[`${nodeId}:${sinkIndex}`]
  const { botId: _dropBot, departmentId: _dropDept, ...base } = sink
  if (binding?.scope === 'department' && binding.departmentId.trim()) {
    return { ...base, scope: 'department', departmentId: binding.departmentId.trim() }
  }
  if (binding?.scope === 'bot' && binding.botId.trim()) {
    return { ...base, scope: 'bot', botId: binding.botId.trim() }
  }
  if (binding?.scope === 'shared' || fallbackToShared) {
    return { ...base, scope: 'shared' }
  }
  return sink
}

function walkRebind<T extends PelagoPipelineNode>(
  node: T,
  bindings: Readonly<Record<string, PelagoBlueprintMemorySinkBinding>>,
  fallbackToShared: boolean,
  depth = 0
): T {
  if (depth > PELAGO_MAX_AST_NESTING) {
    return node
  }
  if (node.kind === 'agent_step' || node.kind === 'remote_agent_step') {
    if (!node.sinks?.length) {
      return node
    }
    return {
      ...node,
      sinks: node.sinks.map((sink, idx) =>
        rebindSink(node.id, idx, sink, bindings, fallbackToShared)
      )
    }
  }
  if (node.kind === 'sequence') {
    return {
      ...node,
      steps: node.steps.map((s) => walkRebind(s, bindings, fallbackToShared, depth + 1))
    }
  }
  if (node.kind === 'parallel') {
    return {
      ...node,
      branches: node.branches.map((b) => walkRebind(b, bindings, fallbackToShared, depth + 1))
    }
  }
  if (node.kind === 'loop') {
    return {
      ...node,
      body: node.body.map((b) => walkRebind(b, bindings, fallbackToShared, depth + 1))
    }
  }
  if (node.kind === 'branch') {
    return {
      ...node,
      thenSteps: node.thenSteps.map((s) => walkRebind(s, bindings, fallbackToShared, depth + 1)),
      ...(node.elseSteps
        ? {
            elseSteps: node.elseSteps.map((s) =>
              walkRebind(s, bindings, fallbackToShared, depth + 1)
            )
          }
        : {})
    }
  }
  return node
}

export function applyMemorySinkRebindings(
  rootNode: PelagoPipelineSequenceNode,
  bindings: Readonly<Record<string, PelagoBlueprintMemorySinkBinding>>,
  fallbackToShared = true
): PelagoPipelineSequenceNode {
  return walkRebind(rootNode, bindings, fallbackToShared, 0)
}

/** Collects direct AND transitive shell gates invoked via referenced local subpipelines (cycle-safe). */
export function collectTransitiveBlueprintShellGates(
  rootNode: PelagoPipelineSequenceNode,
  existingPipelines: readonly Pick<PelagoPipelineDefinition, 'pipelineId' | 'rootNode'>[]
): (PelagoPipelineShellGatePreview & { sourcePipelineId?: string })[] {
  const byId = new Map(existingPipelines.map((p) => [p.pipelineId, p]))
  const results: (PelagoPipelineShellGatePreview & { sourcePipelineId?: string })[] =
    collectPipelineShellGates(rootNode)
  const visited = new Set<string>()
  const walkChildren = (node: PelagoPipelineNode, depth: number): void => {
    if (depth >= PELAGO_MAX_PIPELINE_DEPTH) {
      return
    }
    for (const childId of collectPipelineSubpipelineIds(node)) {
      if (visited.has(childId)) {
        continue
      }
      visited.add(childId)
      const child = byId.get(childId)
      if (!child) {
        continue
      }
      for (const gate of collectPipelineShellGates(child.rootNode)) {
        results.push({ ...gate, sourcePipelineId: childId })
      }
      walkChildren(child.rootNode, depth + 1)
    }
  }
  walkChildren(rootNode, 0)
  return results
}

const WINDOWS_RESERVED_BASENAME_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i

/** Formats a safe filename slug for a single-blueprint download (preserves CJK/Unicode, guards dotfiles & Windows reserved basenames). */
export function buildPipelineBlueprintFilename(name: string): string {
  const cleaned = name
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}._-]+/gu, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
  const slug = Array.from(cleaned)
    .slice(0, 48)
    .join('')
    .replace(/^[-.]+|[-.]+$/g, '')
  const safe =
    !slug || !/[\p{L}\p{N}]/u.test(slug) || WINDOWS_RESERVED_BASENAME_RE.test(slug)
      ? 'pipeline'
      : slug
  return `${safe}.pelago-pipeline.json`
}
