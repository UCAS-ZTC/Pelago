// Tests for W2-09 30-Day Git Hotspot One-Click Team Builder, Heterogeneous Cross-Review & `race` SOP Blueprint.
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { validatePipelineAstStructure } from '../../shared/ztc-bots/pelago-pipeline-ast-checks'
import { buildRaceCompetingBlueprintRoot } from '../../shared/ztc-bots/pelago-race-blueprint'
import { READONLY_GIT_NEGATIVE_PATHSPECS } from '../pelago-direct/pelago-direct-readonly-shell'
import {
  buildHotspotGitLogArgv,
  buildWorkspaceHotspotTeamProposal,
  classifyModelFamily,
  clusterGitHotspotModules,
  proposeHotspotTeamWithHeterogeneousReview
} from './pelago-hotspot-team'

const tempDirs: string[] = []

afterEach(async () => {
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true }).catch(() => undefined)
  }
})

describe('W2-09 30-Day Git Hotspot Team Builder & Heterogeneous Cross-Review', () => {
  it('uses safe fixed-argv git log with READONLY_GIT_NEGATIVE_PATHSPECS and scans a real Git repo end-to-end', async () => {
    const argv = buildHotspotGitLogArgv(30)
    expect(argv[0]).toBe('log')
    expect(argv).toContain('--since=30 days ago')
    for (const spec of READONLY_GIT_NEGATIVE_PATHSPECS) {
      expect(argv).toContain(spec)
    }

    const repo = await mkdtemp(join(tmpdir(), 'pelago-hotspot-repo-'))
    tempDirs.push(repo)
    execFileSync('git', ['init', '-q'], { cwd: repo })
    execFileSync('git', ['config', 'user.email', 'dev@pelago.local'], { cwd: repo })
    execFileSync('git', ['config', 'user.name', 'Pelago Dev'], { cwd: repo })

    await mkdir(join(repo, 'src', 'main', 'pelago-direct'), { recursive: true })
    await mkdir(join(repo, 'src', 'renderer', 'src', 'components'), { recursive: true })
    await writeFile(join(repo, '.env'), 'SECRET_DO_NOT_SCAN=1\n', 'utf8')
    await writeFile(join(repo, 'src', 'main', 'pelago-direct', 'loop.ts'), 'export const a = 1\n', 'utf8')
    execFileSync('git', ['add', '.'], { cwd: repo })
    execFileSync('git', ['commit', '-q', '-m', 'feat: core loop'], { cwd: repo })

    await writeFile(join(repo, 'src', 'main', 'pelago-direct', 'loop.ts'), 'export const a = 2\n', 'utf8')
    await writeFile(join(repo, 'src', 'renderer', 'src', 'components', 'Card.tsx'), 'export const C = 1\n', 'utf8')
    execFileSync('git', ['add', '.'], { cwd: repo })
    execFileSync('git', ['commit', '-q', '-m', 'feat: ui card + loop'], { cwd: repo })

    const proposal = await buildWorkspaceHotspotTeamProposal({
      workspaceDir: repo,
      availableModels: [
        { providerId: 'anthropic', modelId: 'claude-sonnet-4-5', tier: 'balanced' },
        { providerId: 'openai', modelId: 'gpt-5', tier: 'frontier' },
        { providerId: 'google', modelId: 'gemini-2.5-pro', tier: 'balanced' }
      ]
    })

    expect(proposal.commitsAnalyzed).toBe(2)
    expect(proposal.hotspots[0]?.modulePath).toBe('src/main/pelago-direct')
    // Tracked `.env` is excluded by READONLY_GIT_NEGATIVE_PATHSPECS.
    expect(proposal.hotspots.flatMap((h) => h.hotFiles)).not.toContain('.env')
    expect(proposal.heterogeneousCrossReviewVerified).toBe(true)
    expect(proposal.advisoryNote).toBeNull()
    expect(proposal.teamRoles.length).toBeGreaterThanOrEqual(2)
    for (const role of proposal.teamRoles) {
      expect(role.heterogeneousPair).toBe(true)
      expect(role.authorModel.family).not.toBe(role.reviewerModel.family)
    }
    // Generated `race` SOP blueprint passes Pelago AST validator with zero errors!
    expect(validatePipelineAstStructure(proposal.raceBlueprint)).toBeNull()
  })

  it('honestly flags single-family configs instead of faking heterogeneous cross-review', () => {
    expect(classifyModelFamily('claude-opus-4-6', 'anthropic')).toBe('anthropic')
    expect(classifyModelFamily('gpt-5.4', 'openai')).toBe('openai')
    expect(classifyModelFamily('gemini-2.5-pro', 'google')).toBe('google')
    expect(classifyModelFamily('deepseek-r1', 'deepseek')).toBe('deepseek')

    const nowSec = Math.floor(Date.now() / 1000)
    const commits = [
      { sha: 'c1', timestampSec: nowSec - 100, author: 'Alice', files: ['src/main/sqlite/db.ts'] },
      { sha: 'c2', timestampSec: nowSec - 200, author: 'Bob', files: ['src/main/sqlite/db.ts'] }
    ]
    const clustered = clusterGitHotspotModules(commits, { nowSec })
    expect(clustered[0]?.domain).toBe('data')

    const singleFamily = proposeHotspotTeamWithHeterogeneousReview({
      commits,
      availableModels: [
        { providerId: 'openai', modelId: 'gpt-4.1-mini', tier: 'economy' },
        { providerId: 'openai', modelId: 'gpt-5', tier: 'frontier' }
      ]
    })
    expect(singleFamily.heterogeneousCrossReviewVerified).toBe(false)
    expect(singleFamily.distinctModelFamilies).toEqual(['openai'])
    expect(singleFamily.advisoryNote).toContain('Model Routing Center')
  })

  it('builds a valid 3-competitor `race` parallel-competing SOP blueprint AST', () => {
    const ast = buildRaceCompetingBlueprintRoot({
      racerA: { botTarget: 'bot-a', tier: 'balanced', modelFamily: 'anthropic' },
      racerB: { botTarget: 'bot-b', tier: 'balanced', modelFamily: 'openai' },
      racerC: { botTarget: 'bot-c', tier: 'economy', modelFamily: 'google' },
      judgeBotTarget: 'bot-judge',
      judgeTier: 'frontier'
    })
    expect(validatePipelineAstStructure(ast)).toBeNull()
    expect(ast.steps[0]?.kind).toBe('parallel')
    if (ast.steps[0]?.kind === 'parallel') {
      expect(ast.steps[0].branches).toHaveLength(3)
    }
    expect(ast.steps[1]?.kind).toBe('agent_step')
    expect(ast.steps[2]?.kind).toBe('gate_step')
  })
})
