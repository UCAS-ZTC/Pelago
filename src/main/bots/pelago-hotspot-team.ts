// 30-Day Git Hotspot One-Click Team Builder + Heterogeneous Cross-Review + `race` SOP Blueprint generator.
import type { PelagoRoutableTier } from '../../shared/ztc-bots/pelago-model-registry-schema'
import type { PelagoPipelineSequenceNode } from '../../shared/ztc-bots/pelago-pipeline-contract'
import { buildRaceCompetingBlueprintRoot } from '../../shared/ztc-bots/pelago-race-blueprint'
import {
  buildHotspotGitLogArgv,
  parseGitHotspotLogOutput,
  scanWorkspaceGitHotspotCommits,
  type HotspotCommitRecord
} from './pelago-hotspot-git-scan'

export { buildHotspotGitLogArgv, parseGitHotspotLogOutput, scanWorkspaceGitHotspotCommits, type HotspotCommitRecord }

export type HotspotModuleDomain = 'frontend' | 'backend' | 'infra' | 'data' | 'qa' | 'docs' | 'core'

export type GitModuleHotspot = {
  modulePath: string
  domain: HotspotModuleDomain
  commitCount: number
  fileTouches: number
  distinctAuthors: number
  lastTouchedSec: number
  hotspotScore: number
  hotFiles: string[]
}

export type ModelCandidateRef = {
  providerId: string
  modelId: string
  tier: PelagoRoutableTier
  family?: string
}

export type ProposedTeamEmployeeRole = {
  roleId: string
  name: string
  title: string
  ownedModules: string[]
  domain: HotspotModuleDomain
  authorModel: ModelCandidateRef & { family: string }
  reviewerModel: ModelCandidateRef & { family: string }
  heterogeneousPair: boolean
  rationale: string
}

export type HotspotTeamProposal = {
  windowDays: number
  commitsAnalyzed: number
  hotspots: GitModuleHotspot[]
  teamRoles: ProposedTeamEmployeeRole[]
  heterogeneousCrossReviewVerified: boolean
  distinctModelFamilies: string[]
  advisoryNote: string | null
  raceBlueprint: PelagoPipelineSequenceNode
}

const DEFAULT_FALLBACK_MODELS: readonly ModelCandidateRef[] = [
  { providerId: 'anthropic', modelId: 'claude-sonnet-4-5', tier: 'balanced', family: 'anthropic' },
  { providerId: 'openai', modelId: 'gpt-5', tier: 'frontier', family: 'openai' },
  { providerId: 'google', modelId: 'gemini-2.5-pro', tier: 'balanced', family: 'google' }
]

/** Classifies a model/provider pair into a canonical model family for heterogeneous cross-review matching. */
export function classifyModelFamily(modelId: string, providerId = ''): string {
  const hay = `${providerId} ${modelId}`.toLowerCase()
  if (/\b(?:claude|anthropic)\b/.test(hay)) { return 'anthropic' }
  if (/\b(?:gpt-|o1|o3|o4|openai|codex)\b/.test(hay)) { return 'openai' }
  if (/\b(?:gemini|google|vertex)\b/.test(hay)) { return 'google' }
  if (/\bdeepseek\b/.test(hay)) { return 'deepseek' }
  if (/\bqwen\b/.test(hay)) { return 'qwen' }
  if (/\b(?:llama|meta)\b/.test(hay)) { return 'meta' }
  if (/\bmistral\b/.test(hay)) { return 'mistral' }
  if (/\b(?:glm|zhipu)\b/.test(hay)) { return 'zhipu' }
  if (/\b(?:kimi|moonshot)\b/.test(hay)) { return 'moonshot' }
  if (/\b(?:ollama|lmstudio|local)\b/.test(hay)) { return 'local' }
  return providerId.trim().toLowerCase() || 'other'
}

function resolveModuleKey(filePath: string): string {
  const parts = filePath.replaceAll('\\', '/').split('/').filter(Boolean)
  if (parts.length <= 1) { return '(root)' }
  if (parts[0] === 'src' && parts[1] === 'renderer' && parts[2] === 'src' && parts.length >= 4) {
    return parts.slice(0, 4).join('/')
  }
  if (parts[0] === 'src' && parts.length >= 3) {
    return parts.slice(0, 3).join('/')
  }
  if ((parts[0] === 'packages' || parts[0] === 'apps' || parts[0] === 'mobile') && parts.length >= 2) {
    return parts.slice(0, 2).join('/')
  }
  return parts[0]!
}

function inferModuleDomain(modulePath: string, files: readonly string[]): HotspotModuleDomain {
  const hay = `${modulePath} ${files.slice(0, 6).join(' ')}`.toLowerCase()
  if (/(?:test|spec|e2e|qa|vitest|playwright)/.test(hay)) { return 'qa' }
  if (/(?:renderer|components|ui|styles|css|tsx|pages|views|mobile\/app)/.test(hay)) { return 'frontend' }
  if (/(?:sqlite|db|schema|memory|store|ledger|migration|data)/.test(hay)) { return 'data' }
  if (/(?:config|scripts|ci|github|docker|nsis|build|deploy|release)/.test(hay)) { return 'infra' }
  if (/(?:docs|readme|postmortem|i18n|locales|\.md\b)/.test(hay)) { return 'docs' }
  if (/(?:main|server|api|rpc|service|router|gateway|bots|direct)/.test(hay)) { return 'backend' }
  return 'core'
}

/** Clusters commit history into scored architectural module hotspots with recency weighting. */
export function clusterGitHotspotModules(
  commits: readonly HotspotCommitRecord[],
  options: { nowSec?: number; windowDays?: number; maxModules?: number } = {}
): GitModuleHotspot[] {
  const nowSec = options.nowSec ?? Math.floor(Date.now() / 1000)
  const windowSec = Math.max(86_400, (options.windowDays ?? 30) * 86_400)
  const maxModules = Math.max(1, Math.min(12, options.maxModules ?? 5))
  const buckets = new Map<
    string,
    { commits: Set<string>; authors: Set<string>; fileCounts: Map<string, number>; touches: number; lastTouchedSec: number; recencyWeightSum: number }
  >()

  for (const commit of commits) {
    const ageSec = Math.max(0, nowSec - commit.timestampSec)
    const decay = Math.max(0.25, 1 - ageSec / (windowSec * 1.25))
    const touchedInCommit = new Set<string>()
    for (const file of commit.files) {
      const mod = resolveModuleKey(file)
      let bucket = buckets.get(mod)
      if (!bucket) {
        bucket = { commits: new Set(), authors: new Set(), fileCounts: new Map(), touches: 0, lastTouchedSec: 0, recencyWeightSum: 0 }
        buckets.set(mod, bucket)
      }
      bucket.touches += 1
      bucket.fileCounts.set(file, (bucket.fileCounts.get(file) ?? 0) + 1)
      if (commit.timestampSec > bucket.lastTouchedSec) { bucket.lastTouchedSec = commit.timestampSec }
      if (!touchedInCommit.has(mod)) {
        touchedInCommit.add(mod)
        bucket.commits.add(commit.sha || `${commit.timestampSec}:${commit.author}`)
        bucket.authors.add(commit.author)
        bucket.recencyWeightSum += decay
      }
    }
  }

  return [...buckets.entries()]
    .map(([modulePath, b]) => {
      const hotFiles = [...b.fileCounts.entries()]
        .sort((a, c) => c[1] - a[1] || a[0].localeCompare(c[0]))
        .slice(0, 5)
        .map(([file]) => file)
      return {
        modulePath,
        domain: inferModuleDomain(modulePath, hotFiles),
        commitCount: b.commits.size,
        fileTouches: b.touches,
        distinctAuthors: b.authors.size,
        lastTouchedSec: b.lastTouchedSec,
        hotspotScore: Number((b.recencyWeightSum * 2 + Math.log2(1 + b.touches)).toFixed(3)),
        hotFiles
      }
    })
    .sort((a, b) => b.hotspotScore - a.hotspotScore || b.commitCount - a.commitCount)
    .slice(0, maxModules)
}

function roleTitleForDomain(domain: HotspotModuleDomain, index: number): { name: string; title: string } {
  const n = index + 1
  if (domain === 'frontend') { return { name: `UI Engineer ${n}`, title: 'Frontend & Design-System Owner' } }
  if (domain === 'backend') { return { name: `Runtime Engineer ${n}`, title: 'Core Services & Security Owner' } }
  if (domain === 'data') { return { name: `Data Engineer ${n}`, title: 'Storage, SQLite & Memory Owner' } }
  if (domain === 'infra') { return { name: `Release Engineer ${n}`, title: 'Build, CI & Packaging Owner' } }
  if (domain === 'qa') { return { name: `QA Specialist ${n}`, title: 'Verification & Regression Owner' } }
  if (domain === 'docs') { return { name: `Docs Curator ${n}`, title: 'Knowledge & Localization Owner' } }
  return { name: `Module Owner ${n}`, title: 'Core Architecture Owner' }
}

/** Proposes a one-click multi-employee team with heterogeneous model cross-review + `race` SOP blueprint. */
export function proposeHotspotTeamWithHeterogeneousReview(options: {
  commits: readonly HotspotCommitRecord[]
  availableModels?: readonly ModelCandidateRef[]
  windowDays?: number
  maxModules?: number
  nowSec?: number
}): HotspotTeamProposal {
  const windowDays = options.windowDays ?? 30
  const hotspots = clusterGitHotspotModules(options.commits, {
    nowSec: options.nowSec,
    windowDays,
    maxModules: options.maxModules ?? 4
  })
  const rawModels = options.availableModels && options.availableModels.length > 0 ? options.availableModels : DEFAULT_FALLBACK_MODELS
  const catalog = rawModels.map((m) => ({ ...m, family: m.family || classifyModelFamily(m.modelId, m.providerId) }))
  const distinctFamilies = [...new Set(catalog.map((m) => m.family))]

  const pickReviewer = (author: ModelCandidateRef & { family: string }) =>
    catalog.find((m) => m.family !== author.family && m.tier !== author.tier) ??
    catalog.find((m) => m.family !== author.family) ??
    catalog.find((m) => m.modelId !== author.modelId) ??
    author

  const teamRoles: ProposedTeamEmployeeRole[] = hotspots.map((h, idx) => {
    const author = catalog[idx % catalog.length]!
    const reviewer = pickReviewer(author)
    const meta = roleTitleForDomain(h.domain, idx)
    return {
      roleId: `hotspot-${h.domain}-${idx + 1}`,
      name: meta.name,
      title: meta.title,
      ownedModules: [h.modulePath],
      domain: h.domain,
      authorModel: author,
      reviewerModel: reviewer,
      heterogeneousPair: author.family !== reviewer.family,
      rationale: `${h.commitCount} commits (${h.fileTouches} file touches) in ${windowDays}d across ${h.modulePath}; paired ${author.family}/${author.tier} author with ${reviewer.family}/${reviewer.tier} reviewer.`
    }
  })

  const heterogeneousCrossReviewVerified =
    distinctFamilies.length >= 2 && teamRoles.every((r) => r.heterogeneousPair)
  const advisoryNote = heterogeneousCrossReviewVerified
    ? null
    : 'Only one model family is configured in Model Routing Center. Add a second provider/family to unlock true heterogeneous cross-review.'

  const primary = catalog[0]!
  const challenger = pickReviewer(primary)
  const judge = catalog.find((m) => m.family !== primary.family && m.family !== challenger.family) ?? challenger
  const raceBlueprint = buildRaceCompetingBlueprintRoot({
    racerA: { botTarget: teamRoles[0]?.roleId ?? '$chief', tier: primary.tier, modelSpec: `${primary.providerId}@${primary.modelId}`, modelFamily: primary.family },
    racerB: { botTarget: teamRoles[1]?.roleId ?? '$chief', tier: challenger.tier, modelSpec: `${challenger.providerId}@${challenger.modelId}`, modelFamily: challenger.family },
    judgeBotTarget: '$chief',
    judgeTier: judge.tier,
    judgeModelSpec: `${judge.providerId}@${judge.modelId}`
  })

  return {
    windowDays,
    commitsAnalyzed: options.commits.length,
    hotspots,
    teamRoles,
    heterogeneousCrossReviewVerified,
    distinctModelFamilies: distinctFamilies,
    advisoryNote,
    raceBlueprint
  }
}

/** End-to-end helper: scans a real Git workspace over the last 30 days and proposes a team + race blueprint. */
export async function buildWorkspaceHotspotTeamProposal(options: {
  workspaceDir: string
  availableModels?: readonly ModelCandidateRef[]
  windowDays?: number
  maxModules?: number
  signal?: AbortSignal
}): Promise<HotspotTeamProposal> {
  const commits = await scanWorkspaceGitHotspotCommits({
    workspaceDir: options.workspaceDir,
    days: options.windowDays ?? 30,
    signal: options.signal
  })
  return proposeHotspotTeamWithHeterogeneousReview({
    commits,
    availableModels: options.availableModels,
    windowDays: options.windowDays ?? 30,
    maxModules: options.maxModules
  })
}
