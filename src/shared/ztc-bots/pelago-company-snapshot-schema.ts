// Fail-closed strict Zod schema, parser, serializer, and dry-run diff engine for `.pelago.json` company snapshots.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { ZtcEventRuleUpsertParams } from '../ztc-events/ztc-event-schema'
import { PelagoPipelineUpsertParams } from './pelago-pipeline-rpc-params'
import { PELAGO_MAX_DEPARTMENT_DEPTH } from './pelago-department-schema'
import {
  SnapshotBotSchema,
  SnapshotDepartmentSchema,
  SnapshotGroupMetaSchema,
  SnapshotSharedDefaultsSchema,
  SnapshotSkillAudiencesSchema,
  SnapshotSharedSkillFileSchema,
  SnapshotSharedTopicSchema,
  type PelagoSnapshotDepartment
} from './pelago-company-snapshot-sections'
export {
  SnapshotGroupMetaSchema,
  SnapshotSharedSkillFileSchema,
  type PelagoSnapshotBot,
  type PelagoSnapshotDepartment,
  type PelagoSnapshotGroupMeta,
  type PelagoSnapshotSharedDefaults,
  type PelagoSnapshotSharedSkillFile,
  type PelagoSnapshotSharedTopic
} from './pelago-company-snapshot-sections'
import {
  MODEL_FABRIC_MAX_PROVIDERS,
  MODEL_FABRIC_MAX_ROUTE_GROUPS
} from '../model-fabric/model-fabric-schemas'
import {
  PELAGO_SNAPSHOT_MAX_A2A_PEERS,
  SnapshotA2aPeerSchema
} from '../pelago-a2a/pelago-a2a-snapshot-schema'
export {
  SnapshotA2aPeerSchema,
  type PelagoSnapshotA2aPeer
} from '../pelago-a2a/pelago-a2a-snapshot-schema'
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

export const PELAGO_SNAPSHOT_SCHEMA_VERSION = 2 as const
export const PELAGO_SNAPSHOT_MAX_BYTES = 2 * 1024 * 1024
export const PELAGO_SNAPSHOT_MAX_DEPARTMENTS = 100
export const PELAGO_SNAPSHOT_MAX_RULES = 100
export const PELAGO_SNAPSHOT_MAX_PIPELINES = 50
export const PELAGO_SNAPSHOT_MAX_TOPICS = 200
export const PELAGO_SNAPSHOT_MAX_BOTS = 200
export const PELAGO_SNAPSHOT_MAX_SKILL_FILES = 200
export const PELAGO_SNAPSHOT_MAX_GROUP_META = 200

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
      schemaVersion: z.union([z.literal(1), z.literal(2)]),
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
      sharedTopics: z.array(SnapshotSharedTopicSchema).max(PELAGO_SNAPSHOT_MAX_TOPICS).optional(),
      sharedSkills: z
        .array(SnapshotSharedSkillFileSchema)
        .max(PELAGO_SNAPSHOT_MAX_SKILL_FILES)
        .optional(),
      skillAudiences: SnapshotSkillAudiencesSchema.optional(),
      bots: z.array(SnapshotBotSchema).max(PELAGO_SNAPSHOT_MAX_BOTS).optional(),
      groupMeta: z.array(SnapshotGroupMetaSchema).max(PELAGO_SNAPSHOT_MAX_GROUP_META).optional(),
      sharedDefaults: SnapshotSharedDefaultsSchema.optional(),
      eventRules: z.array(SnapshotEventRuleSchema).max(PELAGO_SNAPSHOT_MAX_RULES).optional(),
      pipelines: z.array(SnapshotPipelineSchema).max(PELAGO_SNAPSHOT_MAX_PIPELINES).optional(),
      a2aPeers: z.array(SnapshotA2aPeerSchema).max(PELAGO_SNAPSHOT_MAX_A2A_PEERS).optional()
    })
    .superRefine((snapshot, ctx) => {
      if (snapshot.departments) {
        validateDepartmentTreeInvariants(snapshot.departments, ctx)
      }
      const checkUnique = (
        items: readonly Record<string, unknown>[] | undefined,
        field: string,
        key: string,
        label: string,
        caseInsensitive = false
      ) => {
        if (!items) {
          return
        }
        const seen = new Set<string>()
        for (let i = 0; i < items.length; i += 1) {
          const val = items[i]?.[key]
          if (typeof val !== 'string' || !val) {
            continue
          }
          const norm = caseInsensitive ? val.trim().toLowerCase() : val
          if (seen.has(norm)) {
            ctx.addIssue({
              code: 'custom',
              path: [field, i, key],
              message: `Duplicate ${label} "${val}".`
            })
            return
          }
          seen.add(norm)
        }
      }
      checkUnique(
        snapshot.modelFabricProviders,
        'modelFabricProviders',
        'id',
        'Model Routing Center provider id'
      )
      checkUnique(
        snapshot.modelFabricRouteGroups,
        'modelFabricRouteGroups',
        'id',
        'Model Routing Center route group id'
      )
      checkUnique(snapshot.pipelines, 'pipelines', 'pipelineId', 'SOP pipeline id')
      checkUnique(snapshot.a2aPeers, 'a2aPeers', 'peerId', 'A2A peer id')
      checkUnique(snapshot.sharedTopics, 'sharedTopics', 'name', 'shared topic filename', true)
      checkUnique(snapshot.bots, 'bots', 'name', 'employee name', true)
      checkUnique(snapshot.groupMeta, 'groupMeta', 'groupId', 'group metadata id')
      if (snapshot.sharedSkills) {
        const seenSkillFiles = new Set<string>()
        for (let i = 0; i < snapshot.sharedSkills.length; i += 1) {
          const item = snapshot.sharedSkills[i]!
          const norm = `${item.skillName.trim().toLowerCase()}/${item.relativePath.trim().toLowerCase()}`
          if (seenSkillFiles.has(norm)) {
            ctx.addIssue({
              code: 'custom',
              path: ['sharedSkills', i, 'relativePath'],
              message: `Duplicate shared skill file "${item.skillName}/${item.relativePath}".`
            })
            return
          }
          seenSkillFiles.add(norm)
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
    return { ok: false, error: 'Snapshot contains forbidden prototype keys or exceeds maximum nesting depth.' }
  }
  const checked = PelagoCompanySnapshotSchema.safeParse(raw)
  if (!checked.success) {
    const issue = checked.error.issues[0]
    const path = issue?.path?.length ? `${issue.path.join('.')}: ` : ''
    return { ok: false, error: `${path}${issue?.message ?? 'Invalid company snapshot.'}` }
  }
  return { ok: true, snapshot: checked.data, secretFindings: scanPelagoSnapshotSecrets(checked.data) }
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
  countCrossHostPipelines,
  countCrossHostRules,
  countShellCommandRules,
  type PelagoSnapshotDiffSummary
} from './pelago-company-snapshot-diff'
