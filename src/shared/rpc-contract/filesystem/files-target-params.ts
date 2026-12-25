import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

export const WorktreeSelector = lazyZodSchema(() =>
  z.object({
    worktree: z
      .unknown()
      .transform((v) => (typeof v === 'string' ? v : ''))
      .pipe(z.string().min(1, 'Missing worktree selector'))
  })
)

// Why: optional so older hosts ignore it and older clients keep the legacy trailing batch window;
// unknown future values fall back to legacy instead of rejecting the subscription.
export const FileWatch = lazyZodSchema(() =>
  WorktreeSelector.extend({
    batchCadence: z.enum(['interval']).optional().catch(undefined)
  })
)

export type FileWatchBatchCadence = NonNullable<z.infer<typeof FileWatch>['batchCadence']>

export const PELAGO_TEXT_ENCODING_IDS = [
  'utf-8',
  'utf-8-bom',
  'utf-16le',
  'utf-16be',
  'gb18030',
  'gbk',
  'big5',
  'shift_jis',
  'euc-jp',
  'euc-kr',
  'windows-1252',
  'iso-8859-1',
  'cp866'
] as const

export type PelagoTextEncodingId = (typeof PELAGO_TEXT_ENCODING_IDS)[number]

export const PelagoTextEncodingIdSchema = lazyZodSchema(() => z.enum(PELAGO_TEXT_ENCODING_IDS))

export const FileOpen = lazyZodSchema(() =>
  WorktreeSelector.extend({
    relativePath: z
      .unknown()
      .transform((v) => (typeof v === 'string' ? v : ''))
      .pipe(z.string().min(1, 'Missing relative path')),
    encoding: z.enum(PELAGO_TEXT_ENCODING_IDS).optional()
  })
)
