// Reusable Zod sub-schemas for `.pelago.json` snapshot departments and shared defaults.
import * as z from 'zod'
import { AGENT_CHAT_PERMISSION_MODES } from '../agent-launch/permissions/agent-chat-permission-mode'
import { BOT_AGENTS } from '../bots/bot-record-schemas'
import { ModelFabricSelectionSchema } from '../model-fabric/model-fabric-schemas'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import {
  PELAGO_DEPARTMENT_ACCENTS,
  PELAGO_DEPARTMENT_KINDS,
  PELAGO_GROUP_KINDS,
  isValidPelagoDepartmentId
} from './pelago-department-schema'
import { PelagoModelPolicySchema } from './pelago-model-registry-schema'
import { PelagoBotAuthorityInputSchema, PELAGO_ORG_ROLES } from './pelago-org-schema'
import { isValidZtcSharedTopicName } from './ztc-shared-bot-contract'

const CONTROL_CHAR_PATTERN = /\p{Cc}/u
const SAFE_SKILL_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
const WINDOWS_RESERVED_SEGMENT_RE =
  /^(?:con|prn|aux|nul|clock\$|conin\$|conout\$|com[0-9]|lpt[0-9])(?:[ .]|$)/i
const FORBIDDEN_SNAPSHOT_PATH_CHARS_RE = /[:*?"<>|]/

export function isValidSnapshotSkillName(name: string): boolean {
  if (name !== name.trim() || name.endsWith('.') || name.endsWith(' ')) {
    return false
  }
  return (
    SAFE_SKILL_NAME_RE.test(name) &&
    name !== '.' &&
    name !== '..' &&
    !WINDOWS_RESERVED_SEGMENT_RE.test(name)
  )
}

export function isValidSnapshotSkillRelPath(relPath: string): boolean {
  if (
    relPath.length === 0 ||
    relPath.length > 180 ||
    relPath !== relPath.trim() ||
    relPath.startsWith('/') ||
    relPath.includes('\\') ||
    FORBIDDEN_SNAPSHOT_PATH_CHARS_RE.test(relPath) ||
    CONTROL_CHAR_PATTERN.test(relPath)
  ) {
    return false
  }
  const segments = relPath.split('/')
  if (segments.length > 8) {
    return false
  }
  return segments.every(
    (seg) =>
      seg.length > 0 &&
      seg.length <= 64 &&
      seg !== '.' &&
      seg !== '..' &&
      !seg.startsWith('.') &&
      !seg.endsWith('.') &&
      !seg.endsWith(' ') &&
      !WINDOWS_RESERVED_SEGMENT_RE.test(seg)
  )
}

export const SnapshotDepartmentSchema = lazyZodSchema(() =>
  z.strictObject({
    deptId: z
      .string()
      .trim()
      .refine(isValidPelagoDepartmentId, 'Invalid department ID in snapshot.'),
    name: z
      .string()
      .trim()
      .min(1)
      .max(48)
      .refine(
        (v) => !CONTROL_CHAR_PATTERN.test(v),
        'Department name cannot contain control chars.'
      ),
    kind: z.enum(PELAGO_DEPARTMENT_KINDS),
    kindLabel: z
      .string()
      .trim()
      .max(24)
      .refine(
        (v) => !CONTROL_CHAR_PATTERN.test(v),
        'Department label cannot contain control chars.'
      )
      .nullable()
      .optional(),
    parentDeptId: z
      .string()
      .trim()
      .refine(isValidPelagoDepartmentId, 'Invalid parentDeptId in snapshot.')
      .nullable(),
    headBotId: z
      .string()
      .trim()
      .min(1)
      .max(128)
      .refine(
        (v) => !CONTROL_CHAR_PATTERN.test(v),
        'Department headBotId cannot contain control chars.'
      )
      .nullable()
      .optional(),
    headBotName: z
      .string()
      .trim()
      .min(1)
      .max(48)
      .refine(
        (v) => !CONTROL_CHAR_PATTERN.test(v),
        'Department headBotName cannot contain control chars.'
      )
      .nullable()
      .optional(),
    accentToken: z.enum(PELAGO_DEPARTMENT_ACCENTS),
    sortOrder: z.number().int().min(0).max(10_000),
    autoSyncChannel: z.boolean().optional(),
    charter: z.string().max(4_000).nullable().optional(),
    modelPolicy: PelagoModelPolicySchema.nullable().optional(),
    memory: z.string().max(120_000).optional()
  })
)
export type PelagoSnapshotDepartment = z.infer<typeof SnapshotDepartmentSchema>

/** Explicit allowlist excluding machine-specific `defaultSkillProjects` paths/repo IDs. */
export const SnapshotSharedDefaultsSchema = lazyZodSchema(() =>
  z.strictObject({
    defaultAgent: z.enum(BOT_AGENTS).nullable().optional(),
    defaultPermissionMode: z.enum(AGENT_CHAT_PERMISSION_MODES).nullable().optional(),
    linkAllLocalProjects: z.boolean().optional(),
    defaultGoogleEnabled: z.boolean().optional(),
    defaultHostMcpEnabled: z.boolean().optional(),
    defaultInheritSharedSoul: z.boolean().optional(),
    defaultInheritSharedMemory: z.boolean().optional(),
    defaultInheritSharedSkills: z.boolean().optional(),
    injectTeamRoster: z.boolean().optional(),
    defaultWebAccessEnabled: z.boolean().optional(),
    webAccessAllowedDomains: z.array(z.string().trim().min(1).max(253)).max(100).optional(),
    webAccessBlockedDomains: z.array(z.string().trim().min(1).max(253)).max(100).optional()
  })
)
export type PelagoSnapshotSharedDefaults = z.infer<typeof SnapshotSharedDefaultsSchema>

export const SnapshotSharedTopicSchema = lazyZodSchema(() =>
  z.strictObject({
    name: z
      .string()
      .trim()
      .refine(isValidZtcSharedTopicName, 'Invalid shared topic filename in snapshot.'),
    content: z.string().max(200_000)
  })
)
export type PelagoSnapshotSharedTopic = z.infer<typeof SnapshotSharedTopicSchema>

export const SnapshotSharedSkillFileSchema = lazyZodSchema(() =>
  z.strictObject({
    skillName: z
      .string()
      .refine(isValidSnapshotSkillName, 'Invalid shared skill folder name in snapshot.'),
    relativePath: z
      .string()
      .refine(isValidSnapshotSkillRelPath, 'Invalid shared skill relative file path in snapshot.'),
    content: z.string().max(100_000)
  })
)
export type PelagoSnapshotSharedSkillFile = z.infer<typeof SnapshotSharedSkillFileSchema>

/** Skills not meant for the whole company, by the snapshot's own department and employee ids. */
export const SnapshotSkillAudiencesSchema = lazyZodSchema(() =>
  z
    .array(
      z.strictObject({
        skillName: z.string().refine(isValidSnapshotSkillName),
        departmentIds: z.array(z.string().min(1).max(200)).max(500),
        employeeIds: z.array(z.string().min(1).max(200)).max(500)
      })
    )
    .max(500)
)

/** Portable zero-secret AI employee blueprint entry for `.pelago.json` v2 migration. */
export const SnapshotBotSchema = lazyZodSchema(() =>
  z.strictObject({
    snapshotBotId: z
      .string()
      .trim()
      .min(1)
      .max(128)
      .refine((v) => !CONTROL_CHAR_PATTERN.test(v), 'snapshotBotId cannot contain control chars.')
      .optional(),
    name: z
      .string()
      .trim()
      .min(1)
      .max(48)
      .refine((v) => !CONTROL_CHAR_PATTERN.test(v), 'Bot name cannot contain control chars.'),
    agent: z.enum(BOT_AGENTS),
    role: z.enum(PELAGO_ORG_ROLES).optional(),
    title: z
      .string()
      .trim()
      .max(48)
      .refine((v) => !CONTROL_CHAR_PATTERN.test(v), 'Bot title cannot contain control chars.')
      .nullable()
      .optional(),
    level: z
      .string()
      .trim()
      .max(16)
      .refine((v) => !CONTROL_CHAR_PATTERN.test(v), 'Bot level cannot contain control chars.')
      .nullable()
      .optional(),
    authority: PelagoBotAuthorityInputSchema.nullable().optional(),
    permissionMode: z.enum(AGENT_CHAT_PERMISSION_MODES).nullable().optional(),
    departmentId: z
      .string()
      .trim()
      .refine(isValidPelagoDepartmentId, 'Invalid departmentId on snapshot bot.')
      .nullable()
      .optional(),
    managerName: z
      .string()
      .trim()
      .min(1)
      .max(48)
      .refine((v) => !CONTROL_CHAR_PATTERN.test(v), 'Manager name cannot contain control chars.')
      .nullable()
      .optional(),
    soul: z.string().max(50_000).optional(),
    memory: z.string().max(50_000).optional(),
    inheritSharedSoul: z.boolean().optional(),
    inheritSharedMemory: z.boolean().optional(),
    inheritSharedSkills: z.boolean().optional(),
    modelPolicy: PelagoModelPolicySchema.nullable().optional(),
    modelFabric: ModelFabricSelectionSchema.nullable().optional(),
    webAccessEnabled: z.boolean().optional()
  })
)
export type PelagoSnapshotBot = z.infer<typeof SnapshotBotSchema>

/** Portable zero-secret channel/group purpose & metadata entry for `.pelago.json` v2 migration. */
export const SnapshotGroupMetaSchema = lazyZodSchema(() =>
  z.strictObject({
    groupId: z
      .string()
      .trim()
      .min(1)
      .max(128)
      .refine((v) => !CONTROL_CHAR_PATTERN.test(v), 'Group id cannot contain control chars.'),
    groupName: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .refine((v) => !CONTROL_CHAR_PATTERN.test(v), 'Group name cannot contain control chars.')
      .optional(),
    departmentId: z
      .string()
      .trim()
      .refine(isValidPelagoDepartmentId, 'Invalid departmentId on snapshot groupMeta.')
      .nullable()
      .optional(),
    kind: z.enum(PELAGO_GROUP_KINDS),
    customKindLabel: z
      .string()
      .trim()
      .max(24)
      .refine(
        (v) => !CONTROL_CHAR_PATTERN.test(v),
        'Group kind label cannot contain control chars.'
      )
      .nullable()
      .optional(),
    leaderBotId: z
      .string()
      .trim()
      .min(1)
      .max(128)
      .refine((v) => !CONTROL_CHAR_PATTERN.test(v), 'Leader bot id cannot contain control chars.')
      .nullable()
      .optional(),
    leaderBotName: z
      .string()
      .trim()
      .min(1)
      .max(48)
      .refine((v) => !CONTROL_CHAR_PATTERN.test(v), 'Leader bot name cannot contain control chars.')
      .nullable()
      .optional(),
    purpose: z.string().trim().max(500).nullable().optional()
  })
)
export type PelagoSnapshotGroupMeta = z.infer<typeof SnapshotGroupMetaSchema>
