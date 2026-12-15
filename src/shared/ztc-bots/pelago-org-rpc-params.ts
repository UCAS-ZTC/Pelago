// Extended Pelago governance RPC param schemas (subordinate bot creation & shared skills snapshot sync).
import * as z from 'zod'
import { BotCreate } from '../rpc-contract/bots-lifecycle-params'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import { SnapshotSharedSkillFileSchema } from './pelago-company-snapshot-sections'
import { pelagoBotCallerFields } from './pelago-governance-contract'

/** `bots.create` params extended with optional Pelago bot caller provenance & governance reason. */
export const PelagoBotCreateParams = lazyZodSchema(() =>
  BotCreate.extend({
    ...pelagoBotCallerFields()
  })
)
export type PelagoBotCreateParams = z.infer<typeof PelagoBotCreateParams>

/** Owner-only RPC params to read `_shared/skills/*` text files for `.pelago.json` export. */
export const ZtcSharedSkillsExportParams = lazyZodSchema(() => z.strictObject({}))

/** Owner-only RPC params to restore `_shared/skills/*` text files from `.pelago.json` import. */
export const ZtcSharedSkillsImportParams = lazyZodSchema(() =>
  z.strictObject({
    mode: z.enum(['merge', 'replace']),
    files: z.array(SnapshotSharedSkillFileSchema).max(200)
  })
)
export type ZtcSharedSkillsImportParams = z.infer<typeof ZtcSharedSkillsImportParams>
