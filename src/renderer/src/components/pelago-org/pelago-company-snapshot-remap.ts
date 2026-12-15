// Cross-host ID remapping and unresolved reference tracking for imported `.pelago.json` event rules & SOP pipelines.
import type {
  PelagoSnapshotEventRule,
  PelagoSnapshotImportMode,
  PelagoSnapshotPipeline
} from '../../../../shared/ztc-bots/pelago-company-snapshot-schema'
import type { ZtcEventRule } from '../../../../shared/ztc-events/ztc-event-types'
import { upsertZtcEventRule } from '@/components/ztc-events/ztc-events-client'
import type { PelagoOrgRpcTarget } from './pelago-org-client'
import { collectReferencedSubpipelineIds } from '../../../../shared/ztc-bots/pelago-pipeline-model-apply'
import type {
  PelagoPipelineNode,
  PelagoPipelineSequenceNode,
  PelagoPipelineStepSink
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'

export type SnapshotIdRemapContext = {
  botIdMap: ReadonlyMap<string, string>
  departmentIdMap: ReadonlyMap<string, string>
  liveBotIds: ReadonlySet<string>
  liveBotNamesLower: ReadonlySet<string>
  liveDepartmentIds: ReadonlySet<string>
  pipelineIdMap?: ReadonlyMap<string, string>
  livePipelineIds?: ReadonlySet<string>
}

function isDynamicOrTemplate(ref: string): boolean {
  const trimmed = ref.trim()
  return trimmed.startsWith('$') || trimmed.includes('{{')
}

function remapBotOrDeptTarget(
  raw: string,
  ctx: SnapshotIdRemapContext,
  allowBotName: boolean
): { value: string; unresolved: boolean } {
  const trimmed = raw.trim()
  if (!trimmed || isDynamicOrTemplate(trimmed)) {
    return { value: raw, unresolved: false }
  }
  if (trimmed.toLowerCase().startsWith('dept:')) {
    const rawDeptId = trimmed.slice(5).trim()
    if (!rawDeptId || isDynamicOrTemplate(rawDeptId)) {
      return { value: raw, unresolved: false }
    }
    const mappedDept = ctx.departmentIdMap.get(rawDeptId) ?? rawDeptId
    return {
      value: `dept:${mappedDept}`,
      unresolved: !ctx.liveDepartmentIds.has(mappedDept)
    }
  }
  const mappedBot = ctx.botIdMap.get(trimmed)
  if (mappedBot) {
    return { value: mappedBot, unresolved: !ctx.liveBotIds.has(mappedBot) }
  }
  if (ctx.liveBotIds.has(trimmed)) {
    return { value: trimmed, unresolved: false }
  }
  if (allowBotName && ctx.liveBotNamesLower.has(trimmed.toLowerCase())) {
    return { value: trimmed, unresolved: false }
  }
  return { value: raw, unresolved: true }
}

function remapDepartmentId(
  raw: string,
  ctx: SnapshotIdRemapContext
): { value: string; unresolved: boolean } {
  const trimmed = raw.trim()
  if (!trimmed || isDynamicOrTemplate(trimmed)) {
    return { value: raw, unresolved: false }
  }
  const mapped = ctx.departmentIdMap.get(trimmed) ?? trimmed
  return { value: mapped, unresolved: !ctx.liveDepartmentIds.has(mapped) }
}

function remapPipelineId(raw: string, ctx: SnapshotIdRemapContext): { value: string; unresolved: boolean } {
  const trimmed = raw.trim()
  if (!trimmed || isDynamicOrTemplate(trimmed)) { return { value: raw, unresolved: false } }
  const mapped = ctx.pipelineIdMap?.get(trimmed) ?? trimmed
  return { value: mapped, unresolved: ctx.livePipelineIds ? !ctx.livePipelineIds.has(mapped) : false }
}

/** Orders snapshot pipelines so referenced child subpipelines are imported before their parents (cycle-safe). */
export function sortSnapshotPipelinesChildrenFirst(
  pipelines: readonly PelagoSnapshotPipeline[]
): PelagoSnapshotPipeline[] {
  if (pipelines.length <= 1) { return [...pipelines] }
  const byId = new Map(pipelines.filter((p) => p.pipelineId).map((p) => [p.pipelineId!, p]))
  const visited = new Set<PelagoSnapshotPipeline>()
  const visiting = new Set<PelagoSnapshotPipeline>()
  const ordered: PelagoSnapshotPipeline[] = []
  const visit = (pipe: PelagoSnapshotPipeline): void => {
    if (visited.has(pipe) || visiting.has(pipe)) { return }
    visiting.add(pipe)
    for (const childId of collectReferencedSubpipelineIds(pipe.rootNode)) {
      const child = byId.get(childId)
      if (child) { visit(child) }
    }
    visiting.delete(pipe)
    visited.add(pipe)
    ordered.push(pipe)
  }
  for (const pipe of pipelines) { visit(pipe) }
  return ordered
}

/** Remaps botId / ownerBotId / dept:<id> / pipelineId references inside a snapshot event rule and counts unresolved targets. */
export function remapSnapshotEventRule(
  rule: PelagoSnapshotEventRule,
  ctx: SnapshotIdRemapContext
): { rule: PelagoSnapshotEventRule; unresolvedRefs: number } {
  let unresolvedRefs = 0
  const routes = rule.routes.map((route) => {
    const action = route.action
    if (action.kind === 'wake_bot') {
      const next = remapBotOrDeptTarget(action.botId, ctx, true)
      unresolvedRefs += next.unresolved ? 1 : 0
      return next.value === action.botId ? route : { ...route, action: { ...action, botId: next.value } }
    }
    if ((action.kind === 'upsert_card' || action.kind === 'patch_card') && action.ownerBotId) {
      const next = remapBotOrDeptTarget(action.ownerBotId, ctx, false)
      unresolvedRefs += next.unresolved ? 1 : 0
      return next.value === action.ownerBotId ? route : { ...route, action: { ...action, ownerBotId: next.value } }
    }
    if (action.kind === 'run_pipeline') {
      const next = remapPipelineId(action.pipelineId, ctx)
      unresolvedRefs += next.unresolved ? 1 : 0
      return next.value === action.pipelineId ? route : { ...route, action: { ...action, pipelineId: next.value } }
    }
    if (action.kind === 'run_automation') { unresolvedRefs += 1 }
    return route
  })
  return { rule: { ...rule, routes }, unresolvedRefs }
}

function remapSink(
  sink: PelagoPipelineStepSink,
  ctx: SnapshotIdRemapContext,
  counter: { unresolved: number }
): PelagoPipelineStepSink {
  if ((sink.kind === 'upsert_card' || sink.kind === 'patch_card') && sink.ownerBotId) {
    const next = remapBotOrDeptTarget(sink.ownerBotId, ctx, false)
    if (next.unresolved) {
      counter.unresolved += 1
    }
    return next.value === sink.ownerBotId ? sink : { ...sink, ownerBotId: next.value }
  }
  if (sink.kind === 'append_memory') {
    let nextBotId = sink.botId
    let nextDeptId = sink.departmentId
    if (sink.botId) {
      const mapped = remapBotOrDeptTarget(sink.botId, ctx, false)
      if (mapped.unresolved) {
        counter.unresolved += 1
      }
      nextBotId = mapped.value
    }
    if (sink.departmentId) {
      const mapped = remapDepartmentId(sink.departmentId, ctx)
      if (mapped.unresolved) {
        counter.unresolved += 1
      }
      nextDeptId = mapped.value
    }
    return nextBotId === sink.botId && nextDeptId === sink.departmentId
      ? sink
      : {
          ...sink,
          ...(nextBotId !== undefined ? { botId: nextBotId } : {}),
          ...(nextDeptId !== undefined ? { departmentId: nextDeptId } : {})
        }
  }
  return sink
}

function remapPipelineNode(
  node: PelagoPipelineNode,
  ctx: SnapshotIdRemapContext,
  counter: { unresolved: number }
): PelagoPipelineNode {
  if (node.kind === 'agent_step') {
    const target = remapBotOrDeptTarget(node.botTarget, ctx, true)
    if (target.unresolved) {
      counter.unresolved += 1
    }
    const sinks = node.sinks?.map((sink) => remapSink(sink, ctx, counter))
    return {
      ...node,
      botTarget: target.value,
      ...(sinks ? { sinks } : {})
    }
  }
  if (node.kind === 'remote_agent_step') {
    const sinks = node.sinks?.map((sink) => remapSink(sink, ctx, counter))
    return sinks ? { ...node, sinks } : node
  }
  if (node.kind === 'subpipeline') {
    const next = remapPipelineId(node.pipelineId, ctx)
    if (next.unresolved) {
      counter.unresolved += 1
    }
    return next.value === node.pipelineId ? node : { ...node, pipelineId: next.value }
  }
  if (node.kind === 'sequence') {
    return remapPipelineSequence(node, ctx, counter)
  }
  if (node.kind === 'parallel') {
    return { ...node, branches: node.branches.map((b) => remapPipelineNode(b, ctx, counter)) }
  }
  if (node.kind === 'loop') {
    const body = node.body.map((b) => remapPipelineNode(b, ctx, counter))
    if (node.escalateBotTarget) {
      const esc = remapBotOrDeptTarget(node.escalateBotTarget, ctx, true)
      if (esc.unresolved) {
        counter.unresolved += 1
      }
      return { ...node, body, escalateBotTarget: esc.value }
    }
    return { ...node, body }
  }
  if (node.kind === 'branch') {
    return {
      ...node,
      thenSteps: node.thenSteps.map((s) => remapPipelineNode(s, ctx, counter)),
      ...(node.elseSteps
        ? { elseSteps: node.elseSteps.map((s) => remapPipelineNode(s, ctx, counter)) }
        : {})
    }
  }
  return node
}

function remapPipelineSequence(
  node: PelagoPipelineSequenceNode,
  ctx: SnapshotIdRemapContext,
  counter: { unresolved: number }
): PelagoPipelineSequenceNode {
  return { ...node, steps: node.steps.map((step) => remapPipelineNode(step, ctx, counter)) }
}

/** Remaps ownerBotId, botTarget, escalateBotTarget, and sink bot/department refs across a pipeline AST. */
export function remapSnapshotPipeline(
  pipeline: PelagoSnapshotPipeline,
  ctx: SnapshotIdRemapContext
): { pipeline: PelagoSnapshotPipeline; unresolvedRefs: number } {
  const counter = { unresolved: 0 }
  let ownerBotId = pipeline.ownerBotId
  if (ownerBotId) {
    const mappedOwner = remapBotOrDeptTarget(ownerBotId, ctx, false)
    if (mappedOwner.unresolved) {
      counter.unresolved += 1
    }
    ownerBotId = mappedOwner.value
  }
  const rootNode = remapPipelineSequence(pipeline.rootNode, ctx, counter)
  return {
    pipeline: {
      ...pipeline,
      ...(ownerBotId !== undefined ? { ownerBotId } : {}),
      rootNode
    },
    unresolvedRefs: counter.unresolved
  }
}

export async function importRemappedSnapshotEventRules(args: {
  incomingRules: readonly PelagoSnapshotEventRule[] | undefined
  liveRules: readonly ZtcEventRule[]
  mode: PelagoSnapshotImportMode
  includeShellRules: boolean
  remapContext: SnapshotIdRemapContext
  target: PelagoOrgRpcTarget
}): Promise<{ rulesApplied: number; unresolvedRuleRefs: number }> {
  const liveById = new Map(args.liveRules.map((r) => [r.id, r]))
  const liveByName = new Map(args.liveRules.map((r) => [r.name.trim().toLowerCase(), r]))
  let rulesApplied = 0
  let unresolvedRuleRefs = 0
  for (const rawRule of args.incomingRules ?? []) {
    const hasShell = rawRule.routes.some((route) => route.action.kind === 'run_command')
    if (hasShell && !args.includeShellRules) {
      continue
    }
    const match =
      (rawRule.id !== undefined ? liveById.get(rawRule.id) : undefined) ??
      liveByName.get(rawRule.name.trim().toLowerCase())
    if (match && args.mode === 'merge') {
      continue
    }
    const remapped = remapSnapshotEventRule(rawRule, args.remapContext)
    unresolvedRuleRefs += remapped.unresolvedRefs
    await upsertZtcEventRule(
      match ? { ...remapped.rule, id: match.id } : remapped.rule,
      args.target
    )
    rulesApplied += 1
  }
  return { rulesApplied, unresolvedRuleRefs }
}
