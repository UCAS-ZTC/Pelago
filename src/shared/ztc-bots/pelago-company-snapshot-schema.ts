// Fail-closed strict Zod schema, parser, serializer, and dry-run diff engine for `.pelago.json` company snapshots.
import * as z from 'zod'
import { AGENT_CHAT_PERMISSION_MODES } from '../agent-launch/permissions/agent-chat-permission-mode'
import { BOT_AGENTS } from '../bots/bot-record-schemas'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { ZtcEventRuleUpsertParams } from '../ztc-events/ztc-event-schema'
import { PelagoPipelineUpsertParams } from './pelago-pipeline-rpc-params'
import {
  PELAGO_DEPARTMENT_ACCENTS,
  PELAGO_DEPARTMENT_KINDS,
  PELAGO_MAX_DEPARTMENT_DEPTH,
  isValidPelagoDepartmentId
} from './pelago-department-schema'
import {
  MODEL_FABRIC_MAX_PROVIDERS,
  MODEL_FABRIC_MAX_ROUTE_GROUPS
} from '../model-fabric/model-fabric-schemas'
import {
  SnapshotModelFabricProviderSchema,
  SnapshotModelFabricRouteGroupSchema
} from '../model-fabric/model-fabric-snapshot-schema'
export {
  SnapshotModelFabricProviderSchema,
  SnapshotModelFabricRouteGroupSchema,
  type PelagoSnapshotModelFabricProvider,
  type PelagoSnapshotModelFabricRouteGroup
} from '../model-fabric/model-fabric-snapshot-schema'
import {
  PELAGO_MAX_OVERRIDES,
  PelagoModelClassificationOverrideSchema,
  PelagoModelPolicySchema
} from './pelago-model-registry-schema'
import { PELAGO_GOVERNANCE_POLICIES } from './pelago-org-schema'
import { PelagoOrgTerminologyInputSchema } from './pelago-org-terminology'
import {
  hasForbiddenJsonKey,
  redactUnknownSnapshotTree,
  scanPelagoSnapshotSecrets,
  type PelagoSnapshotSecretFinding
} from './pelago-company-snapshot-redaction'

export {
  redactStringSnapshotSecrets,
  scanPelagoSnapshotSecrets,
  type PelagoSnapshotSecretFinding,
  type PelagoSnapshotSecretKind
} from './pelago-company-snapshot-redaction'

export const PELAGO_SNAPSHOT_SCHEMA_VERSION = 1 as const
export const PELAGO_SNAPSHOT_MAX_BYTES = 2 * 1024 * 1024
export const PELAGO_SNAPSHOT_MAX_DEPARTMENTS = 100
export const PELAGO_SNAPSHOT_MAX_RULES = 100
export const PELAGO_SNAPSHOT_MAX_PIPELINES = 50

const CONTROL_CHAR_PATTERN = /\p{Cc}/u

const SnapshotDepartmentSchema = lazyZodSchema(() =>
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
const SnapshotSharedDefaultsSchema = lazyZodSchema(() =>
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

export const SnapshotEventRuleSchema = lazyZodSchema(() =>
  ZtcEventRuleUpsertParams.omit({ callerSessionId: true, botToken: true, reason: true })
)
export type PelagoSnapshotEventRule = z.infer<typeof SnapshotEventRuleSchema>

export const SnapshotPipelineSchema = lazyZodSchema(() =>
  PelagoPipelineUpsertParams.omit({ callerSessionId: true, botToken: true, reason: true })
)
export type PelagoSnapshotPipeline = z.infer<typeof SnapshotPipelineSchema>

function validateDepartmentTreeInvariants(
  departments: readonly PelagoSnapshotDepartment[],
  ctx: z.RefinementCtx
): void {
  const byId = new Map<string, PelagoSnapshotDepartment>()
  for (let i = 0; i < departments.length; i += 1) {
    const dept = departments[i]!
    if (byId.has(dept.deptId)) {
      ctx.addIssue({
        code: 'custom',
        path: ['departments', i, 'deptId'],
        message: `Duplicate department id "${dept.deptId}".`
      })
      return
    }
    byId.set(dept.deptId, dept)
  }
  for (let i = 0; i < departments.length; i += 1) {
    const dept = departments[i]!
    const visited = new Set<string>([dept.deptId])
    let depth = 1
    let cursor = dept.parentDeptId
    while (cursor !== null) {
      if (visited.has(cursor)) {
        ctx.addIssue({
          code: 'custom',
          path: ['departments', i, 'parentDeptId'],
          message: `Cyclic department hierarchy involving "${dept.deptId}".`
        })
        return
      }
      visited.add(cursor)
      const parent = byId.get(cursor)
      if (!parent) {
        ctx.addIssue({
          code: 'custom',
          path: ['departments', i, 'parentDeptId'],
          message: `Unknown parent department "${cursor}".`
        })
        return
      }
      depth += 1
      if (depth > PELAGO_MAX_DEPARTMENT_DEPTH) {
        ctx.addIssue({
          code: 'custom',
          path: ['departments', i, 'parentDeptId'],
          message: `Department "${dept.deptId}" exceeds max depth ${PELAGO_MAX_DEPARTMENT_DEPTH}.`
        })
        return
      }
      cursor = parent.parentDeptId
    }
  }
}

export const PelagoCompanySnapshotSchema = lazyZodSchema(() =>
  z
    .strictObject({
      schemaVersion: z.literal(PELAGO_SNAPSHOT_SCHEMA_VERSION),
      exportedAt: z.number().int().nonnegative(),
      orgTerminology: PelagoOrgTerminologyInputSchema.optional(),
      governancePolicy: z.enum(PELAGO_GOVERNANCE_POLICIES).optional(),
      defaultDelegationTimeoutMinutes: z.number().int().min(1).max(1440).optional(),
      chiefGroupTriage: z.boolean().optional(),
      departments: z
        .array(SnapshotDepartmentSchema)
        .max(PELAGO_SNAPSHOT_MAX_DEPARTMENTS)
        .optional(),
      modelCatalogOverrides: z
        .array(PelagoModelClassificationOverrideSchema)
        .max(PELAGO_MAX_OVERRIDES)
        .optional(),
      companyModelPolicy: PelagoModelPolicySchema.nullable().optional(),
      modelFabricProviders: z
        .array(SnapshotModelFabricProviderSchema)
        .max(MODEL_FABRIC_MAX_PROVIDERS)
        .optional(),
      modelFabricRouteGroups: z
        .array(SnapshotModelFabricRouteGroupSchema)
        .max(MODEL_FABRIC_MAX_ROUTE_GROUPS)
        .optional(),
      sharedSoul: z.string().max(100_000).optional(),
      sharedMemory: z.string().max(100_000).optional(),
      sharedDefaults: SnapshotSharedDefaultsSchema.optional(),
      eventRules: z.array(SnapshotEventRuleSchema).max(PELAGO_SNAPSHOT_MAX_RULES).optional(),
      pipelines: z.array(SnapshotPipelineSchema).max(PELAGO_SNAPSHOT_MAX_PIPELINES).optional()
    })
    .superRefine((snapshot, ctx) => {
      if (snapshot.departments) {
        validateDepartmentTreeInvariants(snapshot.departments, ctx)
      }
      if (snapshot.modelFabricProviders) {
        const seen = new Set<string>()
        for (let i = 0; i < snapshot.modelFabricProviders.length; i += 1) {
          const id = snapshot.modelFabricProviders[i]!.id
          if (seen.has(id)) {
            ctx.addIssue({
              code: 'custom',
              path: ['modelFabricProviders', i, 'id'],
              message: `Duplicate Model Fabric provider id "${id}".`
            })
            return
          }
          seen.add(id)
        }
      }
      if (snapshot.modelFabricRouteGroups) {
        const seenGroups = new Set<string>()
        for (let i = 0; i < snapshot.modelFabricRouteGroups.length; i += 1) {
          const id = snapshot.modelFabricRouteGroups[i]!.id
          if (seenGroups.has(id)) {
            ctx.addIssue({
              code: 'custom',
              path: ['modelFabricRouteGroups', i, 'id'],
              message: `Duplicate Model Fabric route group id "${id}".`
            })
            return
          }
          seenGroups.add(id)
        }
      }
    })
)
export type PelagoCompanySnapshot = z.infer<typeof PelagoCompanySnapshotSchema>

export type PelagoSnapshotImportMode = 'merge' | 'replace'

export type PelagoSnapshotParseResult =
  | {
      ok: true
      snapshot: PelagoCompanySnapshot
      secretFindings: PelagoSnapshotSecretFinding[]
    }
  | { ok: false; error: string }

function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength
}

/** Fail-closed parser enforcing byte cap, prototype-pollution guard, strict Zod allowlist, and tree depth/cycle checks. */
export function parsePelagoCompanySnapshot(jsonText: string): PelagoSnapshotParseResult {
  if (utf8ByteLength(jsonText) > PELAGO_SNAPSHOT_MAX_BYTES) {
    return { ok: false, error: 'Snapshot file exceeds the 2 MB size limit.' }
  }
  let raw: unknown
  try {
    raw = JSON.parse(jsonText)
  } catch {
    return { ok: false, error: 'Invalid JSON syntax in snapshot file.' }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'Snapshot root must be a JSON object.' }
  }
  if (hasForbiddenJsonKey(raw)) {
    return {
      ok: false,
      error: 'Snapshot contains forbidden prototype keys or exceeds maximum nesting depth.'
    }
  }
  const checked = PelagoCompanySnapshotSchema.safeParse(raw)
  if (!checked.success) {
    const issue = checked.error.issues[0]
    const path = issue?.path?.length ? `${issue.path.join('.')}: ` : ''
    return { ok: false, error: `${path}${issue?.message ?? 'Invalid company snapshot.'}` }
  }
  return {
    ok: true,
    snapshot: checked.data,
    secretFindings: scanPelagoSnapshotSecrets(checked.data)
  }
}

export function redactPelagoCompanySnapshot(
  snapshot: PelagoCompanySnapshot
): PelagoCompanySnapshot {
  const cleaned = redactUnknownSnapshotTree(snapshot)
  return PelagoCompanySnapshotSchema.parse(cleaned)
}

export function serializePelagoCompanySnapshot(snapshot: PelagoCompanySnapshot): string {
  const checked = PelagoCompanySnapshotSchema.parse(snapshot)
  return `${JSON.stringify(checked, null, 2)}\n`
}

export {
  computePelagoSnapshotDiff,
  countCrossHostRules,
  countShellCommandRules,
  type PelagoSnapshotDiffSummary
} from './pelago-company-snapshot-diff'
