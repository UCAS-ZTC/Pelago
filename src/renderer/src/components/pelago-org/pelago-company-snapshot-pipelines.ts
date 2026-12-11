// Sanitized `.pelago.json` export & import helpers for Pelago SOP Pipelines (strips local paths, gates shell pipelines).
import {
  SnapshotPipelineSchema,
  type PelagoCompanySnapshot,
  type PelagoSnapshotImportMode,
  type PelagoSnapshotPipeline
} from '../../../../shared/ztc-bots/pelago-company-snapshot-schema'
import { pipelineContainsShellGate } from '../../../../shared/ztc-bots/pelago-pipeline-ast-checks'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineNode,
  PelagoPipelineSequenceNode
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  isLegacyPipelinesRpcError,
  listPelagoPipelines,
  upsertPelagoPipeline,
  type PelagoPipelinesRpcTarget
} from '../pelago-pipelines/pelago-pipelines-client'

function stripLocalPathsFromNode(node: PelagoPipelineNode): PelagoPipelineNode {
  if (node.kind === 'gate_step' && node.gate.kind === 'shell') {
    const { cwd: _omitted, ...safeGate } = node.gate
    return { ...node, gate: safeGate }
  }
  if (node.kind === 'agent_step' && node.extractConfig?.filePathTemplate) {
    const { filePathTemplate: _omittedPath, ...safeExtract } = node.extractConfig
    return { ...node, extractConfig: safeExtract }
  }
  if (node.kind === 'sequence') {
    return stripLocalPathsFromSequence(node)
  }
  if (node.kind === 'parallel') {
    return { ...node, branches: node.branches.map(stripLocalPathsFromNode) }
  }
  if (node.kind === 'loop') {
    return { ...node, body: node.body.map(stripLocalPathsFromNode) }
  }
  return node
}

function stripLocalPathsFromSequence(node: PelagoPipelineSequenceNode): PelagoPipelineSequenceNode {
  return { ...node, steps: node.steps.map(stripLocalPathsFromNode) }
}

export async function exportSnapshotPipelinesFromHost(
  target: PelagoPipelinesRpcTarget
): Promise<PelagoSnapshotPipeline[] | undefined> {
  const res = await listPelagoPipelines(target, false).catch((err: unknown) => {
    if (isLegacyPipelinesRpcError(err)) {
      return null
    }
    throw err
  })
  if (!res || res.pipelines.length === 0) {
    return undefined
  }
  const out: PelagoSnapshotPipeline[] = []
  for (const pipe of res.pipelines) {
    const sanitizedRoot = stripLocalPathsFromSequence(pipe.rootNode)
    const checked = SnapshotPipelineSchema.safeParse({
      pipelineId: pipe.pipelineId,
      name: pipe.name,
      ...(pipe.description ? { description: pipe.description } : {}),
      enabled: pipe.enabled,
      rootNode: sanitizedRoot,
      defaultState: pipe.defaultState,
      maxTotalCostUsd: pipe.maxTotalCostUsd,
      maxDurationMs: pipe.maxDurationMs,
      maxConcurrentRuns: pipe.maxConcurrentRuns,
      cooldownMs: pipe.cooldownMs
    })
    if (checked.success) {
      out.push(checked.data)
    }
  }
  return out.length > 0 ? out : undefined
}

export async function importSnapshotPipelinesToHost(args: {
  incoming: PelagoCompanySnapshot
  mode: PelagoSnapshotImportMode
  includeShellRules: boolean
  target: PelagoPipelinesRpcTarget
}): Promise<number> {
  const incomingPipes = args.incoming.pipelines ?? []
  if (incomingPipes.length === 0) {
    return 0
  }
  let liveRes: { pipelines: PelagoPipelineDefinition[] } | null = null
  try {
    liveRes = await listPelagoPipelines(args.target, false)
  } catch (err: unknown) {
    if (!isLegacyPipelinesRpcError(err)) {
      throw err
    }
  }
  if (!liveRes) {
    return 0
  }
  const liveById = new Map(liveRes.pipelines.map((p) => [p.pipelineId, p]))
  const liveByName = new Map(liveRes.pipelines.map((p) => [p.name.trim().toLowerCase(), p]))
  const isRemoteHost = args.target.kind === 'environment'
  let applied = 0
  for (const pipe of incomingPipes) {
    if (pipelineContainsShellGate(pipe.rootNode) && (!args.includeShellRules || isRemoteHost)) {
      continue
    }
    const match =
      (pipe.pipelineId ? liveById.get(pipe.pipelineId) : undefined) ??
      liveByName.get(pipe.name.trim().toLowerCase())
    if (match && args.mode === 'merge') {
      continue
    }
    await upsertPelagoPipeline(
      match ? { ...pipe, pipelineId: match.pipelineId } : pipe,
      args.target
    )
    applied += 1
  }
  return applied
}
