// Sanitized `.pelago.json` export & import helpers for Pelago SOP Pipelines and A2A Peers (strips local paths & secrets).
import {
  SnapshotA2aPeerSchema,
  SnapshotPipelineSchema,
  type PelagoCompanySnapshot,
  type PelagoSnapshotA2aPeer,
  type PelagoSnapshotImportMode,
  type PelagoSnapshotPipeline
} from '../../../../shared/ztc-bots/pelago-company-snapshot-schema'
import {
  pipelineContainsShellGate,
  pipelineContainsWriteFileSink
} from '../../../../shared/ztc-bots/pelago-pipeline-ast-checks'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineNode,
  PelagoPipelineSequenceNode
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  fetchPelagoA2aStatus,
  isLegacyA2aRpcError,
  upsertPelagoA2aPeerRpc
} from '../pelago-a2a/pelago-a2a-client'
import {
  isLegacyPipelinesRpcError,
  listPelagoPipelines,
  upsertPelagoPipeline,
  type PelagoPipelinesRpcTarget
} from '../pelago-pipelines/pelago-pipelines-client'
import {
  remapSnapshotPipeline,
  type SnapshotIdRemapContext
} from './pelago-company-snapshot-remap'

function stripLocalPathsFromNode(node: PelagoPipelineNode): PelagoPipelineNode {
  if (node.kind === 'gate_step' && node.gate.kind === 'shell') {
    const { cwd: _omitted, ...safeGate } = node.gate
    return { ...node, gate: safeGate }
  }
  if (node.kind === 'agent_step' && node.extractConfig?.filePathTemplate) {
    const { filePathTemplate: _omittedPath, ...safeExtract } = node.extractConfig
    return { ...node, extractConfig: safeExtract }
  }
  if (node.kind === 'remote_agent_step' && node.verifyAgainstSourcePathTemplate) {
    const { verifyAgainstSourcePathTemplate: _omittedVerify, ...safeRemote } = node
    return safeRemote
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
  if (node.kind === 'branch') {
    return {
      ...node,
      thenSteps: node.thenSteps.map(stripLocalPathsFromNode),
      ...(node.elseSteps ? { elseSteps: node.elseSteps.map(stripLocalPathsFromNode) } : {})
    }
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
    const safeSchedule = pipe.schedule
      ? {
          enabled: pipe.schedule.enabled,
          cron: pipe.schedule.cron,
          ...(pipe.schedule.timezone ? { timezone: pipe.schedule.timezone } : {}),
          ...(pipe.schedule.input ? { input: pipe.schedule.input } : {}),
          ...(pipe.schedule.skipIfRunning !== undefined
            ? { skipIfRunning: pipe.schedule.skipIfRunning }
            : {}),
          ...(pipe.schedule.catchUpWindowMinutes !== undefined
            ? { catchUpWindowMinutes: pipe.schedule.catchUpWindowMinutes }
            : {})
        }
      : undefined
    const checked = SnapshotPipelineSchema.safeParse({
      pipelineId: pipe.pipelineId,
      name: pipe.name,
      ...(pipe.description ? { description: pipe.description } : {}),
      ...(pipe.ownerBotId ? { ownerBotId: pipe.ownerBotId } : {}),
      enabled: pipe.enabled,
      rootNode: sanitizedRoot,
      ...(safeSchedule ? { schedule: safeSchedule } : {}),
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

export async function exportSnapshotA2aPeersFromHost(
  target: PelagoPipelinesRpcTarget
): Promise<PelagoSnapshotA2aPeer[] | undefined> {
  if (target.kind === 'environment') {
    return undefined
  }
  const res = await fetchPelagoA2aStatus(target).catch((err: unknown) => {
    if (isLegacyA2aRpcError(err)) {
      return null
    }
    throw err
  })
  if (!res || res.peers.length === 0) {
    return undefined
  }
  const out: PelagoSnapshotA2aPeer[] = []
  for (const peer of res.peers) {
    const checked = SnapshotA2aPeerSchema.safeParse({
      peerId: peer.peerId,
      name: peer.name,
      cardUrl: peer.cardUrl,
      endpointUrl: peer.endpointUrl,
      allowPrivateNetwork: peer.allowPrivateNetwork,
      authKind: peer.authKind,
      enabled: peer.enabled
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
  includePrivateNetwork?: boolean
  remapContext?: SnapshotIdRemapContext
  target: PelagoPipelinesRpcTarget
}): Promise<{ pipelinesApplied: number; unresolvedPipelineRefs: number }> {
  await importSnapshotA2aPeersToHost({
    incoming: args.incoming,
    mode: args.mode,
    includePrivateNetwork: args.includePrivateNetwork === true,
    target: args.target
  })
  const incomingPipes = args.incoming.pipelines ?? []
  if (incomingPipes.length === 0) {
    return { pipelinesApplied: 0, unresolvedPipelineRefs: 0 }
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
    return { pipelinesApplied: 0, unresolvedPipelineRefs: 0 }
  }
  const liveById = new Map(liveRes.pipelines.map((p) => [p.pipelineId, p]))
  const liveByName = new Map(liveRes.pipelines.map((p) => [p.name.trim().toLowerCase(), p]))
  const isRemoteHost = args.target.kind === 'environment'
  let applied = 0
  let unresolvedPipelineRefs = 0
  for (const rawPipe of incomingPipes) {
    if (
      (pipelineContainsShellGate(rawPipe.rootNode) ||
        pipelineContainsWriteFileSink(rawPipe.rootNode)) &&
      (!args.includeShellRules || isRemoteHost)
    ) {
      continue
    }
    const match =
      (rawPipe.pipelineId ? liveById.get(rawPipe.pipelineId) : undefined) ??
      liveByName.get(rawPipe.name.trim().toLowerCase())
    if (match && args.mode === 'merge') {
      continue
    }
    const remapped = args.remapContext
      ? remapSnapshotPipeline(rawPipe, args.remapContext)
      : { pipeline: rawPipe, unresolvedRefs: 0 }
    unresolvedPipelineRefs += remapped.unresolvedRefs
    const pipe = remapped.pipeline
    // Fail-safe: strip any static local file paths on import AND never auto-arm cron schedules.
    const sanitizedRoot = stripLocalPathsFromSequence(pipe.rootNode)
    const safeSchedule = pipe.schedule
      ? { ...pipe.schedule, enabled: false }
      : args.mode === 'replace'
        ? match?.schedule?.enabled
          ? { ...match.schedule, enabled: false }
          : null
        : undefined
    const safePipe = {
      ...pipe,
      rootNode: sanitizedRoot,
      ...(args.mode === 'replace' ? { description: pipe.description ?? null } : {}),
      ...(safeSchedule !== undefined ? { schedule: safeSchedule } : {})
    }
    const saved = await upsertPelagoPipeline(
      match ? { ...safePipe, pipelineId: match.pipelineId } : safePipe,
      args.target
    )
    const savedPipe = saved.pipeline
    if (savedPipe) {
      liveById.set(savedPipe.pipelineId, savedPipe)
      liveByName.set(savedPipe.name.trim().toLowerCase(), savedPipe)
    }
    applied += 1
  }
  return { pipelinesApplied: applied, unresolvedPipelineRefs }
}

export async function importSnapshotA2aPeersToHost(args: {
  incoming: PelagoCompanySnapshot
  mode: PelagoSnapshotImportMode
  includePrivateNetwork: boolean
  target: PelagoPipelinesRpcTarget
}): Promise<number> {
  const incomingPeers = args.incoming.a2aPeers ?? []
  if (incomingPeers.length === 0 || args.target.kind === 'environment') {
    return 0
  }
  const liveRes = await fetchPelagoA2aStatus(args.target).catch((err: unknown) => {
    if (isLegacyA2aRpcError(err)) {
      return null
    }
    throw err
  })
  if (!liveRes) {
    return 0
  }
  const liveById = new Set(liveRes.peers.map((p) => p.peerId))
  let applied = 0
  for (const peer of incomingPeers) {
    if (liveById.has(peer.peerId) && args.mode === 'merge') {
      continue
    }
    await upsertPelagoA2aPeerRpc(
      {
        peerId: peer.peerId,
        name: peer.name,
        cardUrl: peer.cardUrl,
        ...(peer.endpointUrl ? { endpointUrl: peer.endpointUrl } : {}),
        allowPrivateNetwork: args.includePrivateNetwork ? Boolean(peer.allowPrivateNetwork) : false,
        authKind: peer.authKind ?? 'none',
        enabled: peer.enabled ?? true
      },
      args.target
    )
    liveById.add(peer.peerId)
    applied += 1
  }
  return applied
}
