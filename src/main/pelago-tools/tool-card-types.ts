// Strict compile-time schema for main-process Pelago tool cards (pure data only; zero runtime logic).
import type { PelagoToolSharedCard } from '../../shared/pelago-tools/tool-card-types'
import type { DelegationProgressCopy } from '../bots/pelago-org/pelago-delegation-progress-copy'
import type { PelagoCliCommandTier } from '../pelago-direct/pelago-cli-command-tiers'
import type { CompactToolCategory } from '../pelago-direct/pelago-direct-compact-tool-catalog'
import type { DirectToolAccessKind } from '../pelago-direct/pelago-direct-tool-descriptors'

export type PelagoToolGroup =
  | 'core'
  | 'office'
  | 'presentation'
  | 'web'
  | 'browser'
  | 'vault'
  | 'server'
  | 'collab'

export type PelagoToolCliTierSpec =
  | PelagoCliCommandTier
  | { readonly command: string; readonly tier: PelagoCliCommandTier }

export type PelagoToolFromFileSpec =
  | { readonly kind: 'raw_text'; readonly field: string }
  | { readonly kind: 'trimmed_text'; readonly field: string }
  | { readonly kind: 'first_line_text'; readonly field: string }
  | { readonly kind: 'json_object' }
  | {
      readonly kind: 'json_array_or_field'
      readonly field: string
      readonly copyTrueBoolField?: string
    }
  | {
      readonly kind: 'json_object_or_wrap'
      readonly field: string
      readonly mergeIfFieldPresent?: boolean
    }

export type PelagoToolDelegationActivitySpec =
  | { readonly kind: 'simple'; readonly copyKey: keyof DelegationProgressCopy }
  | {
      readonly kind: 'with_file'
      readonly copyKey: keyof DelegationProgressCopy
      readonly fileCopyKey: keyof DelegationProgressCopy
    }

export type PelagoToolBackgroundLabelMode =
  | 'default'
  | 'command'
  | 'delegation_dispatch'
  | 'a2a_delegate'

export type PelagoToolTrilingualWords = {
  readonly en: string
  readonly zh: string
  readonly 'zh-Hant': string
}

export type PelagoToolCard = PelagoToolSharedCard & {
  readonly group: PelagoToolGroup
  readonly model: {
    readonly description: string
    readonly compactDescription: string | null
    readonly inputSchema: Record<string, unknown>
    readonly searchKeywords: readonly string[]
  }
  readonly descriptor: {
    readonly accessKind: DirectToolAccessKind
    readonly compactCategory: CompactToolCategory
    readonly untrustedOutput: boolean
    readonly managerOnly: boolean
    readonly readOnlyCollab: boolean
  }
  readonly aliases: {
    readonly names: readonly string[]
    readonly noFuzzyTarget: boolean
  }
  readonly cliTier: PelagoToolCliTierSpec | null
  readonly fromFile: PelagoToolFromFileSpec | null
  readonly delegationActivity: PelagoToolDelegationActivitySpec | null
  readonly backgroundPromotion: {
    readonly promotable: boolean
    readonly labelMode: PelagoToolBackgroundLabelMode
  }
  readonly toolWordsTranslations: PelagoToolTrilingualWords | null
}
