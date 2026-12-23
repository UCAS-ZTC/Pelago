// Static Layer 0 built-in exact & heuristic model classification rules (ordered specific -> general).
// Important: "gemini" and "minimax" contain "mini", and words like "pro3"/"foo3" contain "o3" — always match
// explicit model families & separator-anchored tokens before generic `*mini*` / `*max*` / `*o3*` rules.
import {
  BUILTIN_HEURISTIC_RULES_EXTRA,
  BUILTIN_LOCAL_VISION_RULES,
  BUILTIN_NON_CHAT_EXCLUDED_RULES,
  type BuiltinModelRule
} from './pelago-model-registry-table-extra'

export type { BuiltinModelRule } from './pelago-model-registry-table-extra'

export const BUILTIN_EXACT_RULES: Readonly<Record<string, Omit<BuiltinModelRule, 'pattern'>>> = {
  'codebuddy::fast-model': { tier: 'economy', specialties: ['speed'] },
  'codebuddy::balanced-model': { tier: 'balanced', specialties: ['coding', 'tool_use'] },
  'codebuddy::deep-model': {
    tier: 'frontier',
    specialties: ['coding', 'debugging', 'reasoning'],
    quotaWeight: 5
  }
}

export const BUILTIN_HEURISTIC_RULES: readonly BuiltinModelRule[] = [
  ...BUILTIN_NON_CHAT_EXCLUDED_RULES,
  ...BUILTIN_LOCAL_VISION_RULES,
  // Local / free runtimes
  {
    pattern: '*::ollama/*',
    tier: 'economy',
    specialties: ['speed'],
    billingKind: 'local',
    quotaWeight: 0
  },
  {
    pattern: '*::*/ollama/*',
    tier: 'economy',
    specialties: ['speed'],
    billingKind: 'local',
    quotaWeight: 0
  },
  {
    pattern: '*::lmstudio/*',
    tier: 'economy',
    specialties: ['speed'],
    billingKind: 'local',
    quotaWeight: 0
  },
  {
    pattern: '*::local/*',
    tier: 'economy',
    specialties: ['speed'],
    billingKind: 'local',
    quotaWeight: 0
  },
  {
    pattern: '*::*:local',
    tier: 'economy',
    specialties: ['speed'],
    billingKind: 'local',
    quotaWeight: 0
  },

  // Explicit Gemini variants BEFORE any `mini`/`flash`/`think` rules ("gemini" contains "mini"!)
  {
    pattern: '*::*gemini*deep-think*',
    tier: 'frontier',
    specialties: ['reasoning', 'debugging', 'coding', 'long_context'],
    quotaWeight: 5,
    pricing: { inputPer1MUsd: 2.5, outputPer1MUsd: 15, cacheReadPer1MUsd: 0.625 }
  },
  {
    pattern: '*::*gemini*ultra*',
    tier: 'frontier',
    specialties: ['reasoning', 'coding', 'vision', 'long_context'],
    quotaWeight: 5,
    pricing: { inputPer1MUsd: 2.5, outputPer1MUsd: 15, cacheReadPer1MUsd: 0.625 }
  },
  {
    pattern: '*::*gemini*flash*think*',
    tier: 'balanced',
    specialties: ['reasoning', 'speed', 'vision', 'long_context'],
    pricing: { inputPer1MUsd: 0.3, outputPer1MUsd: 3.5, cacheReadPer1MUsd: 0.075 }
  },
  {
    pattern: '*::*gemini*pro*',
    tier: 'balanced',
    specialties: ['coding', 'long_context', 'vision', 'tool_use'],
    pricing: { inputPer1MUsd: 1.25, outputPer1MUsd: 10, cacheReadPer1MUsd: 0.31 }
  },
  {
    pattern: '*::*gemini*flash*',
    tier: 'economy',
    specialties: ['speed', 'vision', 'long_context'],
    pricing: { inputPer1MUsd: 0.3, outputPer1MUsd: 2.5, cacheReadPer1MUsd: 0.075 }
  },

  // Compound mini / balanced exceptions BEFORE generic `*-mini*`
  {
    pattern: '*::*o4-mini*',
    tier: 'balanced',
    specialties: ['reasoning', 'coding', 'speed', 'vision'],
    pricing: { inputPer1MUsd: 1.1, outputPer1MUsd: 4.4, cacheReadPer1MUsd: 0.275 }
  },
  {
    pattern: '*::*o3-mini*',
    tier: 'balanced',
    specialties: ['reasoning', 'coding', 'speed'],
    pricing: { inputPer1MUsd: 1.1, outputPer1MUsd: 4.4, cacheReadPer1MUsd: 0.55 }
  },
  {
    pattern: '*::*codex*mini*',
    tier: 'economy',
    specialties: ['coding', 'speed'],
    pricing: { inputPer1MUsd: 1.5, outputPer1MUsd: 6, cacheReadPer1MUsd: 0.375 }
  },
  {
    pattern: '*::*minimax*',
    tier: 'balanced',
    specialties: ['coding', 'writing', 'tool_use'],
    pricing: { inputPer1MUsd: 0.3, outputPer1MUsd: 1.2, cacheReadPer1MUsd: 0.03 }
  },
  {
    pattern: '*::*flash*think*',
    tier: 'balanced',
    specialties: ['reasoning', 'speed'],
    pricing: { inputPer1MUsd: 0.3, outputPer1MUsd: 3.5, cacheReadPer1MUsd: 0.075 }
  },

  // Explicit flagship families
  {
    pattern: '*::*opus*',
    tier: 'frontier',
    specialties: ['coding', 'debugging', 'reasoning', 'writing', 'tool_use', 'vision'],
    quotaWeight: 5,
    pricing: { inputPer1MUsd: 15, outputPer1MUsd: 75, cacheReadPer1MUsd: 1.5 }
  },
  {
    pattern: '*::*mythos*',
    tier: 'frontier',
    specialties: ['coding', 'debugging', 'reasoning', 'tool_use'],
    quotaWeight: 6
  },
  {
    pattern: '*::*fable*',
    tier: 'frontier',
    specialties: ['coding', 'debugging', 'reasoning', 'tool_use'],
    quotaWeight: 5
  },
  {
    pattern: '*::*deep-think*',
    tier: 'frontier',
    specialties: ['reasoning', 'debugging', 'coding'],
    quotaWeight: 5
  },
  {
    pattern: '*::*deepseek-reasoner*',
    tier: 'frontier',
    specialties: ['reasoning', 'debugging', 'coding'],
    quotaWeight: 3,
    pricing: { inputPer1MUsd: 0.55, outputPer1MUsd: 2.19, cacheReadPer1MUsd: 0.14 }
  },
  {
    pattern: '*::*deepseek-r1*',
    tier: 'frontier',
    specialties: ['reasoning', 'debugging', 'coding'],
    quotaWeight: 3,
    pricing: { inputPer1MUsd: 0.55, outputPer1MUsd: 2.19, cacheReadPer1MUsd: 0.14 }
  },
  {
    pattern: '*::*gpt-6*',
    tier: 'frontier',
    specialties: ['coding', 'debugging', 'reasoning', 'tool_use'],
    quotaWeight: 5
  },
  {
    pattern: '*::*gpt-5*-pro*',
    tier: 'frontier',
    specialties: ['reasoning', 'coding', 'debugging', 'tool_use', 'vision'],
    quotaWeight: 6,
    pricing: { inputPer1MUsd: 15, outputPer1MUsd: 120, cacheReadPer1MUsd: 3.75 }
  },
  // Compact variants of frontier/balanced families MUST precede broader parent globs.
  {
    pattern: '*::*gpt-5*-nano*',
    tier: 'economy',
    specialties: ['speed'],
    pricing: { inputPer1MUsd: 0.05, outputPer1MUsd: 0.4, cacheReadPer1MUsd: 0.005 }
  },
  {
    pattern: '*::*gpt-5*-mini*',
    tier: 'economy',
    specialties: ['speed', 'coding', 'tool_use', 'vision'],
    pricing: { inputPer1MUsd: 0.25, outputPer1MUsd: 2, cacheReadPer1MUsd: 0.025 }
  },
  {
    pattern: '*::*gpt-4.1-nano*',
    tier: 'economy',
    specialties: ['speed', 'vision'],
    pricing: { inputPer1MUsd: 0.1, outputPer1MUsd: 0.4, cacheReadPer1MUsd: 0.025 }
  },
  {
    pattern: '*::*gpt-4.1-mini*',
    tier: 'economy',
    specialties: ['speed', 'coding', 'tool_use', 'vision'],
    pricing: { inputPer1MUsd: 0.4, outputPer1MUsd: 1.6, cacheReadPer1MUsd: 0.1 }
  },
  {
    pattern: '*::*gpt-4o-mini*',
    tier: 'economy',
    specialties: ['speed', 'coding', 'vision'],
    pricing: { inputPer1MUsd: 0.15, outputPer1MUsd: 0.6, cacheReadPer1MUsd: 0.075 }
  },
  {
    pattern: '*::*grok-4*-fast*',
    tier: 'economy',
    specialties: ['speed', 'coding'],
    pricing: { inputPer1MUsd: 0.2, outputPer1MUsd: 0.5, cacheReadPer1MUsd: 0.05 }
  },
  {
    pattern: '*::*grok*mini*',
    tier: 'economy',
    specialties: ['speed', 'reasoning'],
    pricing: { inputPer1MUsd: 0.3, outputPer1MUsd: 0.5, cacheReadPer1MUsd: 0.075 }
  },
  {
    pattern: '*::*gpt-5.4*',
    tier: 'frontier',
    specialties: ['coding', 'debugging', 'reasoning', 'tool_use', 'vision'],
    quotaWeight: 4,
    pricing: { inputPer1MUsd: 2.5, outputPer1MUsd: 15, cacheReadPer1MUsd: 0.25 }
  },
  {
    pattern: '*::*codex*',
    tier: 'frontier',
    specialties: ['coding', 'debugging', 'tool_use'],
    quotaWeight: 4,
    pricing: { inputPer1MUsd: 1.5, outputPer1MUsd: 6, cacheReadPer1MUsd: 0.375 }
  },

  // Separator-anchored `o3` rules (never match `pro3`/`foo3`/`nemo3`)
  {
    pattern: '*::o3',
    tier: 'frontier',
    specialties: ['reasoning', 'debugging', 'coding', 'vision'],
    quotaWeight: 4,
    pricing: { inputPer1MUsd: 2, outputPer1MUsd: 8, cacheReadPer1MUsd: 0.5 }
  },
  {
    pattern: '*::o3-*',
    tier: 'frontier',
    specialties: ['reasoning', 'debugging', 'coding', 'vision'],
    quotaWeight: 4,
    pricing: { inputPer1MUsd: 2, outputPer1MUsd: 8, cacheReadPer1MUsd: 0.5 }
  },
  {
    pattern: '*::*/o3',
    tier: 'frontier',
    specialties: ['reasoning', 'debugging', 'coding', 'vision'],
    quotaWeight: 4,
    pricing: { inputPer1MUsd: 2, outputPer1MUsd: 8, cacheReadPer1MUsd: 0.5 }
  },
  {
    pattern: '*::*/o3-*',
    tier: 'frontier',
    specialties: ['reasoning', 'debugging', 'coding', 'vision'],
    quotaWeight: 4,
    pricing: { inputPer1MUsd: 2, outputPer1MUsd: 8, cacheReadPer1MUsd: 0.5 }
  },
  {
    pattern: '*::*-o3',
    tier: 'frontier',
    specialties: ['reasoning', 'debugging', 'coding', 'vision'],
    quotaWeight: 4,
    pricing: { inputPer1MUsd: 2, outputPer1MUsd: 8, cacheReadPer1MUsd: 0.5 }
  },
  {
    pattern: '*::*-o3-*',
    tier: 'frontier',
    specialties: ['reasoning', 'debugging', 'coding', 'vision'],
    quotaWeight: 4,
    pricing: { inputPer1MUsd: 2, outputPer1MUsd: 8, cacheReadPer1MUsd: 0.5 }
  },

  ...BUILTIN_HEURISTIC_RULES_EXTRA
]
