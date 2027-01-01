import { UNDO_FILE_CHANGE_SHARED_CARD } from '../../../shared/pelago-tools/cards/undo_file_change'
import type { PelagoToolCard } from '../tool-card-types'

export const UNDO_FILE_CHANGE_CARD = {
  ...UNDO_FILE_CHANGE_SHARED_CARD,
  group: 'core' as const,
  model: {
    description:
      'Undo changes to a file and restore the real earlier bytes from Pelago snapshot storage. Use this whenever the owner asks to undo, revert, restore, or go back to a previous version instead of manually editing text back. Without extra options, restores the file to before the latest owner message batch in this chat; changes of this same turn go back one at a time. Called again it goes one step further back; redo: true brings back what was undone. Pass steps to revert the last N changes, list: true to view undoable changes, or even_if_changed: true ONLY after the owner explicitly agrees to overwrite a later edit.',
    compactDescription:
      'Undo changes to a file and restore the real earlier bytes from Pelago snapshots instead of manually editing text back. Default undoes the latest owner-message batch; pass steps (N), list: true, or even_if_changed: true (only after owner agrees to overwrite a later edit).',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description:
            'Workspace-relative path, or absolute path inside an authorized Shared Deliverable Workspace. A folder you deleted in this chat comes back with all its files.'
        },
        steps: {
          type: 'integer',
          description:
            'Optional number of recent changes to undo (>= 1). Omit to undo the latest owner-message batch, or the last change if you made it in this turn.'
        },
        list: {
          type: 'boolean',
          description:
            'When true, list undoable changes for this file (time, who, action, size) without changing disk.'
        },
        redo: {
          type: 'boolean',
          description: 'When true, bring back what the latest undo of this file took away.'
        },
        even_if_changed: {
          type: 'boolean',
          description:
            'Restore even if the file was modified afterward by someone else or another chat. Use ONLY after the owner explicitly agrees.'
        }
      },
      required: ['path']
    },
    searchKeywords: [
      'undo',
      'revert',
      'restore',
      'rollback',
      '\u64a4\u9500',
      '\u64a4\u56de',
      '\u6062\u590d',
      '\u8fd8\u539f',
      '\u56de\u9000'
    ] as const
  },
  descriptor: {
    accessKind: 'edit' as const,
    compactCategory: 'core' as const,
    untrustedOutput: false,
    managerOnly: false,
    readOnlyCollab: false
  },
  aliases: {
    names: [] as const,
    noFuzzyTarget: false
  },
  cliTier: 'routine' as const,
  fromFile: null,
  delegationActivity: {
    kind: 'with_file' as const,
    copyKey: 'toolWriteGeneric' as const,
    fileCopyKey: 'toolWriteFile' as const
  },
  backgroundPromotion: {
    promotable: false,
    labelMode: 'default' as const
  },
  toolWordsTranslations: {
    en: 'Restore an earlier file',
    zh: '\u6062\u590d\u6587\u4ef6\u5230\u4e4b\u524d\u7248\u672c',
    'zh-Hant': '\u9084\u539f\u6a94\u6848\u81f3\u5148\u524d\u7248\u672c'
  }
} satisfies PelagoToolCard
