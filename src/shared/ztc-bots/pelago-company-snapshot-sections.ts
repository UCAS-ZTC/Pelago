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
