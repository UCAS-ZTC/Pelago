// Strict flag allowlist specs for host-governed Pelago collaboration CLI commands.
import type { GovernedFlagSpec } from './pelago-direct-worker-command'

const spec = (values: string, switches = ''): GovernedFlagSpec => ({
  valueFlags: new Set(values.split(' ').filter(Boolean).map((name) => `--${name}`)),
  boolFlags: new Set(`json ${switches}`.trim().split(' ').map((name) => `--${name}`))
})

export type CollabSpecEntry = {
  key: string
  flags: GovernedFlagSpec
  positional?: 'card-id' | 'topic-name' | 'workflow-id' | 'employee'
  otherEngineOnly?: boolean
}

// Excludes `--pin` on `bot card upsert` (owner-only pinning) and excludes all delete/eval/schedule subcommands.
export const BOT_THREE_WORD_COLLAB_SPECS: ReadonlyMap<string, CollabSpecEntry> = new Map([
  [
    'card upsert',
    {
      key: 'bot card upsert',
      flags: spec('card-id file title subtitle markdown status span tag bot', 'shared'),
      positional: 'card-id'
    }
  ],
  [
    'card patch',
    {
      key: 'bot card patch',
      flags: spec(
        'card-id series series-name block x y value label detail-title detail-text detail-file status subtitle max-points bot',
        'shared create-chart'
      ),
      positional: 'card-id'
    }
  ],
  [
    'artifact verify',
    {
      key: 'bot artifact verify',
      flags: spec('title file text source-label claims-file claims-json summary worktree task', 'strict')
    }
  ],
  [
    'artifact extract',
    {
      key: 'bot artifact extract',
      flags: spec(
        'file text title source-label instructions classes passes model worktree task',
        'strict'
      )
    }
  ],
  [
    'shared-memory add',
    {
      key: 'bot shared-memory add',
      flags: spec('text text-file bot artifact spans')
    }
  ],
  [
    'shared-memory topic-write',
    {
      key: 'bot shared-memory topic-write',
      flags: spec('name text text-file'),
      positional: 'topic-name'
    }
  ],
  [
    'dept memory-add',
    {
      key: 'bot dept memory-add',
      flags: spec('dept text text-file reason')
    }
  ],
  [
    'dept memory-set',
    {
      key: 'bot dept memory-set',
      flags: spec('dept text text-file append reason')
    }
  ],
  [
    'pipeline tools',
    {
      key: 'bot pipeline tools',
      flags: spec('employee'),
      positional: 'employee',
      otherEngineOnly: true
    }
  ],
  [
    'pipeline create',
    {
      key: 'bot pipeline create',
      flags: spec('file', 'example'),
      otherEngineOnly: true
    }
  ],
  [
    'pipeline upsert',
    {
      key: 'bot pipeline upsert',
      flags: spec('file reason'),
      otherEngineOnly: true
    }
  ],
  [
    'pipeline confirm',
    {
      key: 'bot pipeline confirm',
      flags: spec('pipeline-id revision'),
      positional: 'workflow-id',
      otherEngineOnly: true
    }
  ],
  [
    'pipeline try',
    {
      key: 'bot pipeline try',
      flags: spec('pipeline-id revision'),
      positional: 'workflow-id',
      otherEngineOnly: true
    }
  ],
  [
    'pipeline discard',
    {
      key: 'bot pipeline discard',
      flags: spec('pipeline-id revision'),
      positional: 'workflow-id',
      otherEngineOnly: true
    }
  ],
  [
    'pipeline pause',
    {
      key: 'bot pipeline pause',
      flags: spec('run-id', 'interrupt'),
      positional: 'workflow-id',
      otherEngineOnly: true
    }
  ],
  [
    'pipeline resume',
    {
      key: 'bot pipeline resume',
      flags: spec('run-id note'),
      positional: 'workflow-id',
      otherEngineOnly: true
    }
  ],
  [
    'pipeline cancel',
    {
      key: 'bot pipeline cancel',
      flags: spec('run-id reason'),
      positional: 'workflow-id',
      otherEngineOnly: true
    }
  ]
])

export const BOT_TWO_WORD_COLLAB_SPECS: ReadonlyMap<string, CollabSpecEntry> = new Map([
  [
    'dispatch',
    {
      key: 'bot dispatch',
      flags: spec(
        'to title body body-file prompt criteria criteria-file batch expected-count parent notify grant tier specialty timeout timeout-minutes max-revisions files'
      )
    }
  ],
  [
    'memory-write',
    {
      key: 'bot memory-write',
      flags: spec('bot text append text-file topic reason', 'dry-run')
    }
  ],
  [
    'skill-write',
    {
      key: 'bot skill-write',
      flags: spec('bot skill text text-file reason', 'dry-run')
    }
  ],
  [
    'suggest',
    {
      key: 'bot suggest',
      flags: spec('title why ask link')
    }
  ]
])

// Host-scoped orchestration read/mailbox commands (excludes `--on`, `--include-remote`, `worker-stop`).
export const ORCHESTRATION_COLLAB_SPECS: ReadonlyMap<string, CollabSpecEntry> = new Map([
  [
    'worker-list',
    {
      key: 'orchestration worker-list',
      flags: spec('run terminal-state cursor limit')
    }
  ],
  [
    'worker-read',
    {
      key: 'orchestration worker-read',
      flags: spec('dispatch source cursor limit')
    }
  ],
  [
    'task-list',
    {
      key: 'orchestration task-list',
      flags: spec('status run from', 'ready brief full')
    }
  ],
  [
    'inbox',
    {
      key: 'orchestration inbox',
      flags: spec('limit terminal run', 'full')
    }
  ],
  [
    'check',
    {
      key: 'orchestration check',
      flags: spec('terminal run ack types timeout-ms retry-request', 'unread peek all format wait')
    }
  ]
])
