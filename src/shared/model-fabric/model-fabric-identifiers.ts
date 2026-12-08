// Leaf identifiers for Model Fabric schemas (prevents import cycles with pelago-model-registry-schema).

export const MODEL_FABRIC_PROTOCOLS = [
  'openai-chat',
  'openai-responses',
  'anthropic-messages',
  'gemini'
] as const
export type ModelFabricProtocol = (typeof MODEL_FABRIC_PROTOCOLS)[number]

export const MODEL_FABRIC_PRESET_IDS = [
  'magpie-local',
  'openai',
  'anthropic',
  'gemini',
  'deepseek',
  'openrouter',
  'siliconflow',
  'dashscope',
  'zhipu',
  'moonshot',
  'minimax',
  'volcengine',
  'ollama',
  'custom'
] as const
export type ModelFabricPresetId = (typeof MODEL_FABRIC_PRESET_IDS)[number]

export const MODEL_FABRIC_AUTH_MODES = [
  'auto',
  'x-api-key',
  'bearer',
  'x-goog-api-key',
  'none'
] as const
export type ModelFabricAuthMode = (typeof MODEL_FABRIC_AUTH_MODES)[number]

export const MODEL_FABRIC_LEARNED_AUTH_MODES = ['x-api-key', 'bearer'] as const
export type ModelFabricLearnedAuthMode = (typeof MODEL_FABRIC_LEARNED_AUTH_MODES)[number]

export const MODEL_FABRIC_PROVIDER_ID_RE = /^[a-z0-9][a-z0-9_-]{0,62}$/
export const MODEL_FABRIC_KEY_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}$/

const FORBIDDEN_OBJECT_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'tostring',
  'valueof',
  'hasownproperty',
  'isprototypeof',
  'propertyisenumerable',
  'tolocalestring'
])

export function isSafeModelFabricProviderId(value: string): boolean {
  return MODEL_FABRIC_PROVIDER_ID_RE.test(value) && !FORBIDDEN_OBJECT_KEYS.has(value.toLowerCase())
}

export function isSafeModelFabricKeyId(value: string): boolean {
  return MODEL_FABRIC_KEY_ID_RE.test(value) && !FORBIDDEN_OBJECT_KEYS.has(value.toLowerCase())
}
