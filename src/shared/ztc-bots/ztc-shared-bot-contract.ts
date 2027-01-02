// ZTC shared bot configuration contract: opt-out inheritance helpers, constants, and RPC param schemas.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { OptionalString } from '../rpc-contract/rpc-param-primitives'
import { pelagoBotCallerFields } from './pelago-governance-contract'
import { ZtcEvidenceRefSchema } from './pelago-verified-artifact-rpc-params'

/** Underscore-prefixed directory under ~/.pelago/bots/, guaranteed never to collide with BotSchema.folder. */
export const ZTC_SHARED_FOLDER_NAME = '_shared'
export const ZTC_SHARED_SOUL_FILE = 'SOUL.md'
export const ZTC_SHARED_MEMORY_FILE = 'MEMORY.md'
export const ZTC_SHARED_DEFAULTS_FILE = 'defaults.json'
export const ZTC_SHARED_MEMORY_BOT_ID = '__ztc_shared__'
export const ZTC_SHARED_MEMORY_LINE_CAP = 120
// Allow ASCII or Unicode/CJK characters in topic names while blocking path separators, control chars, and Windows-illegal characters.
export const ZTC_SHARED_TOPIC_NAME_PATTERN =
  /^[^\s./\\<>:"|?*\p{Cc}][^\r\n/\\<>:"|?*\p{Cc}]{0,63}\.md$/iu
const WINDOWS_RESERVED_DEVICE_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i

export {
  ZTC_SHARED_MEMORY_SEED,
  ZTC_SHARED_MEMORY_SEED_INTROS,
  ZTC_SHARED_SOUL_SEED,
  buildLocalizedSharedMemorySeed,
  buildLocalizedSharedSoulSeed,
  isDefaultZtcSharedMemory,
  isDefaultZtcSharedSoul,
  normalizeSharedSeedLocale,
  type ZtcSharedSeedLocale
} from './ztc-shared-seed-templates'

export function ztcBotSharedSoulEnabled(bot?: { inheritSharedSoul?: boolean } | null): boolean {
  return bot?.inheritSharedSoul !== false
}

export function ztcBotSharedMemoryEnabled(bot?: { inheritSharedMemory?: boolean } | null): boolean {
  return bot?.inheritSharedMemory !== false
}

export function ztcBotSharedSkillsEnabled(bot?: { inheritSharedSkills?: boolean } | null): boolean {
  return bot?.inheritSharedSkills !== false
}

export function isValidZtcSharedTopicName(name: string): boolean {
  if (!ZTC_SHARED_TOPIC_NAME_PATTERN.test(name) || name.includes('..')) {
    return false
  }
  const stem = name.slice(0, -3)
  return !WINDOWS_RESERVED_DEVICE_RE.test(stem)
}

export type ZtcSharedBotSnapshot = {
  folder: string
  soul: string
  soulSignature: string
  memory: string
  topics: string[]
}

const TopicNameSchema = lazyZodSchema(() =>
  z
    .string()
    .trim()
    .refine(isValidZtcSharedTopicName, 'Topic file name must be a safe topic-name.md filename')
)

export const ZtcSharedEmptyParams = lazyZodSchema(() => z.object({}))

export const ZtcSharedGetParams = lazyZodSchema(() =>
  z.object({
    locale: z.string().max(128).optional()
  })
)

export const ZtcSharedSaveSoulParams = lazyZodSchema(() =>
  z.strictObject({
    text: z.string().max(100_000),
    expectedSignature: z.string().max(128).optional(),
    /** Shows what would change and changes nothing. */
    dryRun: z.boolean().optional(),
    ...pelagoBotCallerFields()
  })
)

export const ZtcSharedMemoryAddParams = lazyZodSchema(() =>
  z.strictObject({
    text: z.string().trim().min(1, 'Missing memory text').max(2_000),
    botId: OptionalString,
    evidence: ZtcEvidenceRefSchema.optional(),
    ...pelagoBotCallerFields()
  })
)

export const ZtcSharedMemoryEditParams = lazyZodSchema(() =>
  z.strictObject({
    fact: z.string().max(2_000).optional(),
    text: z.string().max(2_000),
    ...pelagoBotCallerFields()
  })
)

export const ZtcSharedMemoryForgetParams = lazyZodSchema(() =>
  z.strictObject({
    fact: z.string().trim().min(1, 'Missing fact to forget').max(2_000),
    /** From a command: a part of the fact will do when it fits only one. A click names the fact itself. */
    allowPart: z.boolean().optional(),
    botId: OptionalString,
    ...pelagoBotCallerFields()
  })
)

export const ZtcSharedMemoryUndoParams = lazyZodSchema(() =>
  z.strictObject({
    id: z.string().min(1).max(128),
    ...pelagoBotCallerFields()
  })
)

export const ZtcSharedMemorySearchParams = lazyZodSchema(() =>
  z.strictObject({
    query: z.string().trim().min(1, 'Missing search query').max(500),
    dryRun: z.boolean().optional(),
    limit: z.number().int().min(1).max(100).optional(),
    orderBy: z.enum(['hybrid', 'chronology_desc', 'chronology_asc']).optional()
  })
)

export const ZtcSharedMemoryConsolidateParams = lazyZodSchema(() =>
  z.strictObject({
    lookbackHours: z.number().int().min(1).max(720).optional(),
    locale: z.enum(['zh', 'zh-Hant', 'en']).optional()
  })
)

export const ZtcSharedMemoryStatusParams = lazyZodSchema(() => z.strictObject({}))

export const ZtcSharedTopicReadParams = lazyZodSchema(() =>
  z.strictObject({
    name: TopicNameSchema
  })
)

export const ZtcSharedTopicWriteParams = lazyZodSchema(() =>
  z.strictObject({
    name: TopicNameSchema,
    content: z.string().max(200_000),
    expectedSignature: z.string().max(128).optional(),
    ...pelagoBotCallerFields()
  })
)

export const ZtcSharedTopicDeleteParams = lazyZodSchema(() =>
  z.strictObject({
    name: TopicNameSchema,
    ...pelagoBotCallerFields()
  })
)
