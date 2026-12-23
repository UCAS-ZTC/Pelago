// Secondary built-in heuristic model classification rules (balanced, economy, and generic frontier fallbacks).
// Appended in strict priority order after the specific rules in `pelago-model-registry-table.ts`.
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

export const BUILTIN_NON_CHAT_EXCLUDED_RULES: readonly BuiltinModelRule[] = [
  // Speech-to-text, ASR, TTS, embedding, rerank, moderation & image-only models are never chat LLM routes
  { pattern: '*::*whisper*', tier: 'excluded', specialties: [] },
  { pattern: '*::*transcribe*', tier: 'excluded', specialties: [] },
  { pattern: '*::*sensevoice*', tier: 'excluded', specialties: [] },
  { pattern: '*::*paraformer*', tier: 'excluded', specialties: [] },
  { pattern: '*::*fun-asr*', tier: 'excluded', specialties: [] },
  { pattern: '*::*-asr', tier: 'excluded', specialties: [] },
  { pattern: '*::*-asr-*', tier: 'excluded', specialties: [] },
  { pattern: '*::*-stt', tier: 'excluded', specialties: [] },
  { pattern: '*::*-stt-*', tier: 'excluded', specialties: [] },
  { pattern: '*::*cosyvoice*', tier: 'excluded', specialties: [] },
  { pattern: '*::*kokoro*', tier: 'excluded', specialties: [] },
  { pattern: '*::*bark*', tier: 'excluded', specialties: [] },
  { pattern: '*::*fish-speech*', tier: 'excluded', specialties: [] },
  { pattern: '*::*speech-01*', tier: 'excluded', specialties: [] },
  { pattern: '*::*speech-02*', tier: 'excluded', specialties: [] },
  { pattern: '*::tts-*', tier: 'excluded', specialties: [] },
  { pattern: '*::*/tts-*', tier: 'excluded', specialties: [] },
  { pattern: '*::*-tts', tier: 'excluded', specialties: [] },
  { pattern: '*::*-tts-*', tier: 'excluded', specialties: [] },
  { pattern: '*::*embedding*', tier: 'excluded', specialties: [] },
  { pattern: '*::*embed-*', tier: 'excluded', specialties: [] },
  { pattern: '*::*rerank*', tier: 'excluded', specialties: [] },
  { pattern: '*::*moderation*', tier: 'excluded', specialties: [] },
  { pattern: '*::*dall-e*', tier: 'excluded', specialties: [] },
  { pattern: '*::*gpt-image*', tier: 'excluded', specialties: [] },
  { pattern: '*::*flux*', tier: 'excluded', specialties: [] },
  { pattern: '*::*imagen*', tier: 'excluded', specialties: [] },
  { pattern: '*::*stable-diffusion*', tier: 'excluded', specialties: [] },
  { pattern: '*::*sdxl*', tier: 'excluded', specialties: [] },
  { pattern: '*::*seedream*', tier: 'excluded', specialties: [] },
  { pattern: '*::*kolors*', tier: 'excluded', specialties: [] },
  { pattern: '*::*midjourney*', tier: 'excluded', specialties: [] },
  { pattern: '*::*ideogram*', tier: 'excluded', specialties: [] },
  { pattern: '*::*bge-*', tier: 'excluded', specialties: [] },
  { pattern: '*::e5-*', tier: 'excluded', specialties: [] },
  { pattern: '*::*/e5-*', tier: 'excluded', specialties: [] },
  { pattern: '*::m3e-*', tier: 'excluded', specialties: [] },
  { pattern: '*::*/m3e-*', tier: 'excluded', specialties: [] },
  { pattern: '*::gte-*', tier: 'excluded', specialties: [] },
  { pattern: '*::*/gte-*', tier: 'excluded', specialties: [] }
]

export const BUILTIN_LOCAL_VISION_RULES: readonly BuiltinModelRule[] = [
  { pattern: '*::*ollama*qwen*vl*', tier: 'economy', specialties: ['speed', 'vision'], billingKind: 'local', quotaWeight: 0 },
  { pattern: '*::*ollama*llava*', tier: 'economy', specialties: ['speed', 'vision'], billingKind: 'local', quotaWeight: 0 },
  { pattern: '*::*ollama*gemma3*', tier: 'economy', specialties: ['speed', 'vision'], billingKind: 'local', quotaWeight: 0 },
  { pattern: '*::*ollama*minicpm-v*', tier: 'economy', specialties: ['speed', 'vision'], billingKind: 'local', quotaWeight: 0 },
  { pattern: '*::*ollama*vision*', tier: 'economy', specialties: ['speed', 'vision'], billingKind: 'local', quotaWeight: 0 },
  { pattern: '*::*ollama*internvl*', tier: 'economy', specialties: ['speed', 'vision'], billingKind: 'local', quotaWeight: 0 },
  { pattern: '*::*ollama*moondream*', tier: 'economy', specialties: ['speed', 'vision'], billingKind: 'local', quotaWeight: 0 },
  { pattern: '*::*lmstudio*vl*', tier: 'economy', specialties: ['speed', 'vision'], billingKind: 'local', quotaWeight: 0 },
  { pattern: '*::*lmstudio*vision*', tier: 'economy', specialties: ['speed', 'vision'], billingKind: 'local', quotaWeight: 0 }
]

export const BUILTIN_HEURISTIC_RULES_EXTRA: readonly BuiltinModelRule[] = [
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
    specialties: ['coding', 'debugging', 'tool_use'],
    pricing: { inputPer1MUsd: 0.4, outputPer1MUsd: 1.6, cacheReadPer1MUsd: 0.08 }
  },
  {
    pattern: '*::*qwen*vl*',
    tier: 'balanced',
    specialties: ['vision', 'writing', 'tool_use'],
    pricing: { inputPer1MUsd: 0.4, outputPer1MUsd: 1.2, cacheReadPer1MUsd: 0.08 }
  },
  {
    pattern: '*::*glm-4v*',
    tier: 'balanced',
    specialties: ['vision', 'writing', 'tool_use'],
    pricing: { inputPer1MUsd: 0.5, outputPer1MUsd: 2, cacheReadPer1MUsd: 0.1 }
  },
  {
    pattern: '*::*glm-4.1v*',
    tier: 'balanced',
    specialties: ['vision', 'writing', 'tool_use'],
    pricing: { inputPer1MUsd: 0.5, outputPer1MUsd: 2, cacheReadPer1MUsd: 0.1 }
  },
  {
    pattern: '*::*glm-4.5v*',
    tier: 'balanced',
    specialties: ['vision', 'writing', 'tool_use'],
    pricing: { inputPer1MUsd: 0.5, outputPer1MUsd: 2, cacheReadPer1MUsd: 0.1 }
  },
  {
    pattern: '*::*glm-4.6v*',
    tier: 'balanced',
    specialties: ['vision', 'writing', 'tool_use'],
    pricing: { inputPer1MUsd: 0.5, outputPer1MUsd: 2, cacheReadPer1MUsd: 0.1 }
  },
  {
    pattern: '*::*glm-4*-vision*',
    tier: 'balanced',
    specialties: ['vision', 'writing', 'tool_use'],
    pricing: { inputPer1MUsd: 0.5, outputPer1MUsd: 2, cacheReadPer1MUsd: 0.1 }
  },
  {
    pattern: '*::*kimi-k2.5*',
    tier: 'balanced',
    specialties: ['coding', 'long_context', 'writing', 'tool_use', 'vision'],
    pricing: { inputPer1MUsd: 0.6, outputPer1MUsd: 2.5, cacheReadPer1MUsd: 0.15 }
  },
  {
    pattern: '*::*kimi-k2*',
    tier: 'balanced',
    specialties: ['coding', 'long_context', 'writing', 'tool_use'],
    pricing: { inputPer1MUsd: 0.6, outputPer1MUsd: 2.5, cacheReadPer1MUsd: 0.15 }
  },
  {
    pattern: '*::*glm-4*',
    tier: 'balanced',
    specialties: ['writing', 'coding', 'tool_use'],
    pricing: { inputPer1MUsd: 0.5, outputPer1MUsd: 2, cacheReadPer1MUsd: 0.1 }
  },
  {
    pattern: '*::*glm-5*',
    tier: 'balanced',
    specialties: ['writing', 'coding', 'tool_use'],
    pricing: { inputPer1MUsd: 0.5, outputPer1MUsd: 2, cacheReadPer1MUsd: 0.1 }
  },
  {
    pattern: '*::*grok-4*',
    tier: 'balanced',
    specialties: ['coding', 'reasoning', 'speed', 'vision'],
    pricing: { inputPer1MUsd: 3, outputPer1MUsd: 15, cacheReadPer1MUsd: 0.75 }
  },
  {
    pattern: '*::*grok-3*',
    tier: 'balanced',
    specialties: ['coding', 'reasoning', 'writing'],
    pricing: { inputPer1MUsd: 3, outputPer1MUsd: 15, cacheReadPer1MUsd: 0.75 }
  },

  // Explicit economy families (separator-anchored `mini` so unrelated substrings never match)
  {
    pattern: '*::*haiku*',
    tier: 'economy',
    specialties: ['speed', 'tool_use', 'vision'],
    pricing: { inputPer1MUsd: 0.8, outputPer1MUsd: 4, cacheReadPer1MUsd: 0.08 }
  },
  {
    pattern: '*::*flash*',
    tier: 'economy',
    specialties: ['speed', 'long_context'],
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

  // Generic balanced GPT / Qwen / Kimi / GLM / Grok families (checked after compact economy variants)
  {
    pattern: '*::*gpt-5*',
    tier: 'balanced',
    specialties: ['coding', 'tool_use', 'vision'],
    pricing: { inputPer1MUsd: 1.25, outputPer1MUsd: 10, cacheReadPer1MUsd: 0.125 }
  },
  {
    pattern: '*::*gpt-4.1*',
    tier: 'balanced',
    specialties: ['coding', 'tool_use', 'long_context', 'vision'],
    pricing: { inputPer1MUsd: 2, outputPer1MUsd: 8, cacheReadPer1MUsd: 0.5 }
  },
  {
    pattern: '*::*gpt-4o*',
    tier: 'balanced',
    specialties: ['writing', 'vision', 'tool_use'],
    pricing: { inputPer1MUsd: 2.5, outputPer1MUsd: 10, cacheReadPer1MUsd: 1.25 }
  },
  {
    pattern: '*::*qwen*',
    tier: 'balanced',
    specialties: ['coding', 'writing', 'tool_use'],
    pricing: { inputPer1MUsd: 0.4, outputPer1MUsd: 1.2, cacheReadPer1MUsd: 0.08 }
  },
  {
    pattern: '*::*kimi*',
    tier: 'balanced',
    specialties: ['coding', 'long_context', 'writing', 'tool_use'],
    pricing: { inputPer1MUsd: 0.6, outputPer1MUsd: 2.5, cacheReadPer1MUsd: 0.15 }
  },
  {
    pattern: '*::*glm*',
    tier: 'balanced',
    specialties: ['writing', 'coding', 'tool_use'],
    pricing: { inputPer1MUsd: 0.5, outputPer1MUsd: 2, cacheReadPer1MUsd: 0.1 }
  },
  {
    pattern: '*::*grok*',
    tier: 'balanced',
    specialties: ['coding', 'reasoning', 'writing'],
    pricing: { inputPer1MUsd: 3, outputPer1MUsd: 15, cacheReadPer1MUsd: 0.75 }
  },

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
