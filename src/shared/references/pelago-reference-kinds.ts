// Shared 12-kind Pelago bidirectional reference taxonomy, constants, and prefix aliases (pure TS, zero Node/Electron).

export const PELAGO_REFERENCE_SCHEME = 'pelago://'
export const PELAGO_REFERENCE_POINTER_CARD_MAX_CHARS = 600
export const PELAGO_REFERENCE_MAX_LABEL_LENGTH = 80
export const PELAGO_REFERENCE_MAX_URI_LENGTH = 2048

/** Transient scratch references live 30 minutes from capture unless cited in a message. */
export const PELAGO_SCRATCH_TTL_MS = 30 * 60 * 1000
/** Single expiry reminder window before an uncited scratch clip expires. */
export const PELAGO_SCRATCH_REMIND_BEFORE_MS = 3 * 60 * 1000
/** Upper bound on text stored inside a single scratch clip. */
export const PELAGO_SCRATCH_MAX_TEXT_CHARS = 50_000
/** Maximum scratch references allowed per single outgoing message. */
export const PELAGO_SCRATCH_LIMIT_PER_MESSAGE = 5

export const PELAGO_REFERENCE_KINDS = [
  'file',
  'bot',
  'chat',
  'sop',
  'approval',
  'task',
  'memory',
  'artifact',
  'cron',
  'worktree',
  'pr',
  'scratch'
] as const

export type PelagoReferenceKind = (typeof PELAGO_REFERENCE_KINDS)[number]

export type PelagoReferenceScope = 'thread' | 'workspace' | 'global'

export type PelagoReferenceKindMeta = {
  readonly label: string
  readonly order: number
  readonly prefixes: readonly string[]
  readonly modelHint: string
  readonly scope: PelagoReferenceScope
}

export const PELAGO_REFERENCE_KIND_META: Readonly<Record<PelagoReferenceKind, PelagoReferenceKindMeta>> = {
  scratch: {
    label: 'Scratch',
    order: 5,
    prefixes: ['scratch', 'clip', 'ref', '\u6682\u5b58', '\u4e34\u65f6', '\u53c2\u8003'],
    modelHint:
      'A 30-minute temporary clip on the table; once cited in a sent message it is preserved permanently. Never fabricate expired content.',
    scope: 'global'
  },
  file: {
    label: 'File',
    order: 10,
    prefixes: ['file', 'f', 'path', '\u6587\u4ef6'],
    modelHint:
      'A workspace file or directory. Resolve with full=true (or read_file) only when the compact pointer card is insufficient.',
    scope: 'workspace'
  },
  bot: {
    label: 'Employee',
    order: 20,
    prefixes: ['bot', 'employee', 'agent', '\u5458\u5de5', '\u667a\u80fd\u4f53'],
    modelHint: 'A Pelago AI employee with role, department, authority, and model routing tier.',
    scope: 'global'
  },
  chat: {
    label: 'Chat',
    order: 30,
    prefixes: ['chat', 'thread', 'session', '\u5bf9\u8bdd', '\u4f1a\u8bdd'],
    modelHint: 'A conversation thread. Pointer card shows title and brief; full=true loads scrubbed transcript excerpts.',
    scope: 'global'
  },
  sop: {
    label: 'SOP Pipeline',
    order: 40,
    prefixes: ['sop', 'pipeline', 'workflow', '\u6d41\u7a0b'],
    modelHint: 'A declarative Pelago SOP pipeline with stages, quality gates, and run history.',
    scope: 'global'
  },
  approval: {
    label: 'Approval',
    order: 50,
    prefixes: ['approval', 'proposal', 'gate', '\u5ba1\u6279'],
    modelHint: 'A governance approval proposal with status, ScreenAskID, and audit context.',
    scope: 'global'
  },
  task: {
    label: 'Task',
    order: 60,
    prefixes: ['task', 'delegation', 'todo', '\u4efb\u52a1', '\u59d4\u6d3e'],
    modelHint: 'A delegated task or work item with assignee, acceptance criteria, and settlement status.',
    scope: 'global'
  },
  memory: {
    label: 'Memory',
    order: 70,
    prefixes: ['memory', 'mem', 'brain', '\u8bb0\u5fc6'],
    modelHint: 'A verified shared-brain or employee memory entry with provenance links.',
    scope: 'global'
  },
  artifact: {
    label: 'Artifact',
    order: 80,
    prefixes: ['artifact', 'art', 'doc', '\u5236\u54c1', '\u51ed\u8bc1'],
    modelHint: 'A source-grounded PelagoVerifiedArtifact with verdict and line-anchored spans.',
    scope: 'global'
  },
  cron: {
    label: 'Schedule',
    order: 90,
    prefixes: ['cron', 'schedule', 'automation', '\u5b9a\u65f6', '\u5de1\u68c0'],
    modelHint: 'A scheduled automation or cron patrol with expression, enabled flag, and last run status.',
    scope: 'global'
  },
  worktree: {
    label: 'Worktree',
    order: 100,
    prefixes: ['worktree', 'wt', 'branch', '\u5de5\u4f5c\u6811'],
    modelHint: 'A git worktree or workspace folder with branch and active path.',
    scope: 'workspace'
  },
  pr: {
    label: 'Pull Request',
    order: 110,
    prefixes: ['pr', 'pull', 'ci', '\u5408\u5e76\u8bf7\u6c42'],
    modelHint: 'A pull request with branch, CI check status, and review summary.',
    scope: 'workspace'
  }
}

const KIND_SET: ReadonlySet<string> = new Set(PELAGO_REFERENCE_KINDS)

export function isPelagoReferenceKind(value: string): value is PelagoReferenceKind {
  return KIND_SET.has(value)
}

export function normalizePelagoKindAlias(alias: string): string {
  return alias.toLowerCase().replace(/\s+/g, '')
}

const PREFIX_TO_KIND: ReadonlyMap<string, PelagoReferenceKind> = (() => {
  const map = new Map<string, PelagoReferenceKind>()
  for (const kind of PELAGO_REFERENCE_KINDS) {
    map.set(kind, kind)
    for (const prefix of PELAGO_REFERENCE_KIND_META[kind].prefixes) {
      map.set(normalizePelagoKindAlias(prefix), kind)
    }
  }
  return map
})()

export function pelagoKindForPrefix(prefix: string): PelagoReferenceKind | null {
  return PREFIX_TO_KIND.get(normalizePelagoKindAlias(prefix)) ?? null
}
