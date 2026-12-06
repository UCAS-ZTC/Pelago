// Static Layer 0 built-in exact & heuristic model classification rules (ordered specific -> general).
// Important: "gemini" and "minimax" contain "mini", and words like "pro3"/"foo3" contain "o3" — always match
// explicit model families & separator-anchored tokens before generic `*mini*` / `*max*` / `*o3*` rules.
import type {
  PelagoBillingKind,
  PelagoModelPricing,
  PelagoModelSpecialty,
  PelagoModelTier
} from './pelago-model-registry-schema'

export type BuiltinModelRule = {
  pattern: string
  tier: PelagoModelTier
  specialties: PelagoModelSpecialty[]
  billingKind?: PelagoBillingKind
  quotaWeight?: number
  pricing?: PelagoModelPricing
}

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
    quotaWeight: 5
  },
  {
    pattern: '*::*gemini*ultra*',
    tier: 'frontier',
    specialties: ['reasoning', 'coding', 'vision', 'long_context'],
    quotaWeight: 5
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
  { pattern: '*::*o4-mini*', tier: 'balanced', specialties: ['reasoning', 'coding', 'speed'] },
  { pattern: '*::*o3-mini*', tier: 'balanced', specialties: ['reasoning', 'coding', 'speed'] },
  { pattern: '*::*codex*mini*', tier: 'economy', specialties: ['coding', 'speed'] },
  { pattern: '*::*minimax*', tier: 'balanced', specialties: ['coding', 'writing', 'tool_use'] },
  { pattern: '*::*flash*think*', tier: 'balanced', specialties: ['reasoning', 'speed'] },

  // Explicit flagship families
  {
    pattern: '*::*opus*',
    tier: 'frontier',
    specialties: ['coding', 'debugging', 'reasoning', 'writing', 'tool_use'],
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
    quotaWeight: 3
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
    specialties: ['reasoning', 'coding', 'debugging', 'tool_use'],
    quotaWeight: 6
  },
  // Compact variants of frontier/balanced families MUST precede broader parent globs.
  { pattern: '*::*gpt-5.4-nano*', tier: 'economy', specialties: ['speed'] },
  { pattern: '*::*gpt-5.4-mini*', tier: 'economy', specialties: ['speed', 'coding', 'tool_use'] },
  { pattern: '*::*grok-4*-fast*', tier: 'economy', specialties: ['speed', 'coding'] },
  {
    pattern: '*::*gpt-5.4*',
    tier: 'frontier',
    specialties: ['coding', 'debugging', 'reasoning', 'tool_use', 'vision'],
    quotaWeight: 4
  },
  {
    pattern: '*::*codex*',
    tier: 'frontier',
    specialties: ['coding', 'debugging', 'tool_use'],
    quotaWeight: 4
  },

  // Separator-anchored `o3` rules (never match `pro3`/`foo3`/`nemo3`)
  {
    pattern: '*::o3',
    tier: 'frontier',
    specialties: ['reasoning', 'debugging', 'coding'],
    quotaWeight: 4
  },
  {
    pattern: '*::o3-*',
    tier: 'frontier',
    specialties: ['reasoning', 'debugging', 'coding'],
    quotaWeight: 4
  },
  {
    pattern: '*::*/o3',
    tier: 'frontier',
    specialties: ['reasoning', 'debugging', 'coding'],
    quotaWeight: 4
  },
  {
    pattern: '*::*/o3-*',
    tier: 'frontier',
    specialties: ['reasoning', 'debugging', 'coding'],
    quotaWeight: 4
  },
  {
    pattern: '*::*-o3',
    tier: 'frontier',
    specialties: ['reasoning', 'debugging', 'coding'],
    quotaWeight: 4
  },
  {
    pattern: '*::*-o3-*',
    tier: 'frontier',
    specialties: ['reasoning', 'debugging', 'coding'],
    quotaWeight: 4
  },

  // Explicit balanced families BEFORE generic `*think*`/`*max*` (preserves coding/tool_use!)
  {
    pattern: '*::*sonnet*',
    tier: 'balanced',
    specialties: ['coding', 'tool_use', 'writing', 'vision'],
    pricing: { inputPer1MUsd: 3, outputPer1MUsd: 15, cacheReadPer1MUsd: 0.3 }
  },
  {
    pattern: '*::*qwen*coder*',
    tier: 'balanced',
    specialties: ['coding', 'debugging', 'tool_use']
  },
  {
    pattern: '*::*kimi-k2*',
    tier: 'balanced',
    specialties: ['coding', 'long_context', 'writing', 'tool_use']
  },
  { pattern: '*::*glm-4*', tier: 'balanced', specialties: ['writing', 'coding', 'tool_use'] },
  { pattern: '*::*grok-4*', tier: 'balanced', specialties: ['coding', 'reasoning', 'speed'] },

  // Explicit economy families (separator-anchored `mini` so unrelated substrings never match)
  {
    pattern: '*::*haiku*',
    tier: 'economy',
    specialties: ['speed', 'tool_use'],
    pricing: { inputPer1MUsd: 0.8, outputPer1MUsd: 4, cacheReadPer1MUsd: 0.08 }
  },
  {
    pattern: '*::*flash*',
    tier: 'economy',
    specialties: ['speed', 'vision', 'long_context'],
    pricing: { inputPer1MUsd: 0.3, outputPer1MUsd: 2.5, cacheReadPer1MUsd: 0.075 }
  },
  { pattern: '*::*-nano*', tier: 'economy', specialties: ['speed'] },
  { pattern: '*::*-lite*', tier: 'economy', specialties: ['speed'] },
  { pattern: '*::*-mini', tier: 'economy', specialties: ['speed', 'coding'] },
  { pattern: '*::*-mini-*', tier: 'economy', specialties: ['speed', 'coding'] },
  { pattern: '*::*_mini*', tier: 'economy', specialties: ['speed', 'coding'] },
  { pattern: '*::mini-*', tier: 'economy', specialties: ['speed', 'coding'] },
  { pattern: '*::*/mini-*', tier: 'economy', specialties: ['speed', 'coding'] },
  { pattern: '*::*-fast*', tier: 'economy', specialties: ['speed'] },
  {
    pattern: '*::*deepseek-chat*',
    tier: 'economy',
    specialties: ['speed', 'coding', 'writing'],
    pricing: { inputPer1MUsd: 0.27, outputPer1MUsd: 1.1, cacheReadPer1MUsd: 0.07 }
  },
  {
    pattern: '*::*deepseek-v3*',
    tier: 'economy',
    specialties: ['speed', 'coding'],
    pricing: { inputPer1MUsd: 0.27, outputPer1MUsd: 1.1, cacheReadPer1MUsd: 0.07 }
  },

  // Generic balanced GPT families (checked after `-mini`/`-nano`/`-pro`/`5.4`)
  { pattern: '*::*gpt-5*', tier: 'balanced', specialties: ['coding', 'tool_use', 'vision'] },
  { pattern: '*::*gpt-4o*', tier: 'balanced', specialties: ['writing', 'vision', 'tool_use'] },

  // Generic frontier reasoning/max fallbacks (preserve coding/tool_use!)
  {
    pattern: '*::*think*',
    tier: 'frontier',
    specialties: ['reasoning', 'debugging', 'coding', 'tool_use'],
    quotaWeight: 4
  },
  {
    pattern: '*::*reason*',
    tier: 'frontier',
    specialties: ['reasoning', 'debugging', 'coding', 'tool_use'],
    quotaWeight: 4
  },
  {
    pattern: '*::*-ultra*',
    tier: 'frontier',
    specialties: ['reasoning', 'coding', 'tool_use'],
    quotaWeight: 5
  },
  {
    pattern: '*::*-max',
    tier: 'frontier',
    specialties: ['coding', 'reasoning', 'tool_use'],
    quotaWeight: 5
  },
  {
    pattern: '*::*-max-*',
    tier: 'frontier',
    specialties: ['coding', 'reasoning', 'tool_use'],
    quotaWeight: 5
  }
]
