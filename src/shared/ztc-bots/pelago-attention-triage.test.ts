// Unit tests for W2-01 3-tier attention triage, HEARTBEAT_OK suppression, and tidyGist summaries.
import { describe, expect, it } from 'vitest'
import {
  isQuietHeartbeatText,
  isQuietScheduledBriefing,
  partitionAttentionTriage,
  tidyAttentionGist
} from './pelago-attention-triage'

describe('W2-01 pelago-attention-triage', () => {
  it('detects HEARTBEAT_OK, no-output sentinels, and silent patrol check-ins', () => {
    expect(isQuietHeartbeatText('HEARTBEAT_OK')).toBe(true)
    expect(isQuietHeartbeatText('All systems checked: HEARTBEAT_OK.')).toBe(true)
    expect(isQuietHeartbeatText('(no output)')).toBe(true)
    expect(isQuietHeartbeatText('Routine patrol ok.')).toBe(true)
    expect(isQuietHeartbeatText('例行巡检正常')).toBe(true)
    expect(isQuietHeartbeatText('心跳正常。')).toBe(true)
    expect(isQuietHeartbeatText('Deploy failed with 502 on production checkout')).toBe(false)
    expect(isQuietHeartbeatText('')).toBe(false)
  })

  it('classifies quiet scheduled briefings without suppressing real digests', () => {
    expect(isQuietScheduledBriefing('')).toBe(true)
    expect(isQuietScheduledBriefing('### HEARTBEAT_OK\n---')).toBe(true)
    expect(isQuietScheduledBriefing('# Daily Briefing\n- 3 PRs merged today')).toBe(false)
  })

  it('produces crisp single-line tidyGist summaries stripping markdown, openers, and corrections', () => {
    expect(tidyAttentionGist('## Daily Summary:\n- **Heads up:** Revenue grew 14% WoW...')).toBe(
      'Revenue grew 14% WoW'
    )
    // The id Pelago gave a task says nothing to its owner.
    expect(tidyAttentionGist('测试主管的委派 D-be24ae6cafde41cb 我没法用附件交付')).toBe(
      '测试主管的委派 我没法用附件交付'
    )
    expect(tidyAttentionGist('等待审批（P-f65943a9）后继续')).toBe('等待审批 后继续')
    expect(tidyAttentionGist('Use plan D-12 for this')).toBe('Use plan D-12 for this')
    expect(tidyAttentionGist('汇报一下：昨天...不对，今天下午三点完成发布：')).toBe(
      '今天下午三点完成发布'
    )
    expect(tidyAttentionGist('My Task\n[Report](https://example.com) ready for review', 'My Task')).toBe(
      'Report ready for review'
    )
  })

  it('partitions into attention / items / quiet and NEVER settles attention decisions', () => {
    const now = 1_000_000
    const all = [
      { id: 'approval:1', tier: 'attention' as const },
      { id: 'cli:1', tier: 'attention' as const },
      { id: 'del:submitted', tier: 'items' as const },
      { id: 'bot:update', tier: 'items' as const },
      { id: 'bot:snoozed', tier: 'items' as const },
      { id: 'bot:heartbeat', tier: 'quiet' as const }
    ]

    const result = partitionAttentionTriage(all, {
      // Even if an attention ID were passed into settledItemIds, attention must remain preserved.
      settledItemIds: new Set(['approval:1', 'del:submitted']),
      snoozedUntilById: new Map([['bot:snoozed', now + 60_000]]),
      now
    })

    expect(result.attention.map((x) => x.id)).toEqual(['approval:1', 'cli:1'])
    expect(result.items.map((x) => x.id)).toEqual(['bot:update'])
    expect(result.quiet.map((x) => x.id)).toEqual(['bot:heartbeat'])
    expect(result.settledCount).toBe(1)
    expect(result.snoozedCount).toBe(1)
  })
})
