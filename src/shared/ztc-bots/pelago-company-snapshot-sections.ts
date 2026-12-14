// Reusable Zod sub-schemas for `.pelago.json` snapshot departments and shared defaults.
import * as z from 'zod'
import { AGENT_CHAT_PERMISSION_MODES } from '../agent-launch/permissions/agent-chat-permission-mode'
import { BOT_AGENTS } from '../bots/bot-record-schemas'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import {
  PELAGO_DEPARTMENT_ACCENTS,
  PELAGO_DEPARTMENT_KINDS,
  isValidPelagoDepartmentId
} from './pelago-department-schema'
import { PelagoModelPolicySchema } from './pelago-model-registry-schema'
import { PELAGO_ORG_ROLES } from './pelago-org-schema'
import { isValidZtcSharedTopicName } from './ztc-shared-bot-contract'

const CONTROL_CHAR_PATTERN = /\p{Cc}/u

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
    injectTeamRoster: z.boolean().optional()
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

/** Portable zero-secret AI employee blueprint entry for `.pelago.json` v2 migration. */
export const SnapshotBotSchema = lazyZodSchema(() =>
  z.strictObject({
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
    inheritSharedSoul: z.boolean().optional(),
    inheritSharedMemory: z.boolean().optional(),
    inheritSharedSkills: z.boolean().optional(),
    modelPolicy: PelagoModelPolicySchema.nullable().optional()
  })
)
export type PelagoSnapshotBot = z.infer<typeof SnapshotBotSchema>
