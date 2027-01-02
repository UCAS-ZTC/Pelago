// Shared RPC schemas & staged write payload contracts for Pelago hierarchical subordinate read/write.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { pelagoBotCallerFields } from './pelago-governance-contract'

export const PELAGO_SUBORDINATE_SLUG_RE = /^[a-z0-9][a-z0-9-_]{0,63}$/
const SHA256_HEX_RE = /^[a-f0-9]{64}$/i

export const PELAGO_STAGED_ARTIFACT_KINDS = [
  'soul',
  'description',
  'private_memory',
  'private_skill',
  'shared_skill'
] as const
export type PelagoStagedArtifactKind = (typeof PELAGO_STAGED_ARTIFACT_KINDS)[number]

export type PelagoStagedArtifactDiff = {
  artifactKind: PelagoStagedArtifactKind
  targetLabel: string
  beforeContent: string
  afterContent: string
  baseSha256: string
  afterSha256: string
  diffSummary: string
  diffPreview?: string
  topicName?: string
  skillName?: string
  existedBefore?: boolean
}

export type PelagoStagedWritePayload = PelagoStagedArtifactDiff & {
  kind: 'subordinate_staged_write'
  targetBotId: string
  targetBotName: string
  stagedArtifacts?: PelagoStagedArtifactDiff[]
}

export type PelagoSubordinateInspectSkillSummary = {
  slug: string
  name: string
  description: string | null
}

export type PelagoDescriptionSource = 'stored' | 'soul_derived' | 'none'

export type PelagoEffectiveManagerAssignment =
  | 'explicit'
  | 'default_chief'
  | 'department_head'
  | 'owner'

export type PelagoSubordinateInspectResult = {
  profile: {
    id: string
    name: string
    description: string | null
    storedDescription: string | null
    descriptionSource: PelagoDescriptionSource
    descriptionSha256: string
    agent: string
    paused: boolean
    org: {
      role: string
      title: string | null
      level: string | null
      department: string | null
      departmentId: string | null
      managerBotId: string | null
      effectiveManagerBotId: string | null
      effectiveManagerName: string | null
      managerAssignment: PelagoEffectiveManagerAssignment
    }
    inheritSharedSoul: boolean
    inheritSharedMemory: boolean
    inheritSharedSkills: boolean
  }
  soul: string
  soulSha256: string
  memory?: string
  memorySha256?: string
  memoryTopics?: string[]
  topic?: {
    name: string
    exists: boolean
    content: string
    sha256: string
  }
  skills?: PelagoSubordinateInspectSkillSummary[]
  skill?: {
    slug: string
    exists: boolean
    content: string
    sha256: string
  }
}

export const PelagoSubordinateInspectParams = lazyZodSchema(() =>
  z.strictObject({
    botId: z.string().min(1),
    includeMemory: z.boolean().optional(),
    includeSkills: z.boolean().optional(),
    skillName: z.string().trim().min(1).max(64).optional(),
    topicName: z.string().trim().min(1).max(64).optional(),
    ...pelagoBotCallerFields()
  })
)

export const PelagoSubordinateMemoryWriteParams = lazyZodSchema(() =>
  z.strictObject({
    botId: z.string().min(1),
    text: z.string().max(120_000).optional(),
    append: z.string().max(40_000).optional(),
    topic: z.string().trim().min(1).max(64).optional(),
    expectedBaseSha256: z.string().regex(SHA256_HEX_RE).optional(),
    dryRun: z.boolean().optional(),
    ...pelagoBotCallerFields()
  })
)

export const PelagoSubordinateSkillWriteParams = lazyZodSchema(() =>
  z.strictObject({
    botId: z.string().min(1),
    skill: z.string().trim().min(1).max(64),
    text: z.string().max(120_000),
    expectedBaseSha256: z.string().regex(SHA256_HEX_RE).optional(),
    dryRun: z.boolean().optional(),
    ...pelagoBotCallerFields()
  })
)

export const PelagoGovernanceMatrixParams = lazyZodSchema(() =>
  z.strictObject({
    botId: z.string().min(1).optional(),
    ...pelagoBotCallerFields()
  })
)
