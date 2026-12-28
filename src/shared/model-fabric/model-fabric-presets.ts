// Static curated Model Routing Center provider presets (zero scrapers).
import type {
  ModelFabricAuthMode,
  ModelFabricPresetId,
  ModelFabricProtocol
} from './model-fabric-identifiers'

export type ModelFabricPreset = {
  id: ModelFabricPresetId
  label: string
  /** Where the provider lets its users create an API key. */
  keyPageUrl?: string
  defaultBaseUrl: string
  defaultBaseUrlByProtocol?: Partial<Record<ModelFabricProtocol, string>>
  defaultProtocol: ModelFabricProtocol
  supportedProtocols: readonly ModelFabricProtocol[]
  defaultAuthMode: ModelFabricAuthMode
  defaultAuthModeByProtocol?: Partial<Record<ModelFabricProtocol, ModelFabricAuthMode>>
  requiresApiKey: boolean
  autoDiscoverModels: boolean
  isLocalLoopback: boolean
  suggestedCurrency: 'USD' | 'CNY'
  suggestedModels: readonly string[]
}

export const MODEL_FABRIC_MAGPIE_DEFAULT_URL = 'http://127.0.0.1:3425'

export const MODEL_FABRIC_PRESETS: readonly ModelFabricPreset[] = [
  {
    id: 'magpie-local',
    label: 'Model Routing Center (Local)',
    defaultBaseUrl: MODEL_FABRIC_MAGPIE_DEFAULT_URL,
    defaultProtocol: 'openai-chat',
    supportedProtocols: ['openai-chat', 'anthropic-messages', 'openai-responses', 'gemini'],
    defaultAuthMode: 'none',
    requiresApiKey: false,
    autoDiscoverModels: true,
    isLocalLoopback: true,
    suggestedCurrency: 'USD',
    suggestedModels: []
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    keyPageUrl: 'https://platform.deepseek.com/api_keys',
    defaultBaseUrl: 'https://api.deepseek.com/v1',
    defaultBaseUrlByProtocol: {
      'anthropic-messages': 'https://api.deepseek.com/anthropic'
    },
    defaultProtocol: 'openai-chat',
    supportedProtocols: ['openai-chat', 'anthropic-messages'],
    defaultAuthMode: 'bearer',
    defaultAuthModeByProtocol: { 'anthropic-messages': 'auto' },
    requiresApiKey: true,
    autoDiscoverModels: true,
    isLocalLoopback: false,
    suggestedCurrency: 'CNY',
    suggestedModels: ['deepseek-chat', 'deepseek-reasoner']
  },
  {
    id: 'openai',
    label: 'OpenAI',
    keyPageUrl: 'https://platform.openai.com/api-keys',
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultProtocol: 'openai-responses',
    supportedProtocols: ['openai-responses', 'openai-chat'],
    defaultAuthMode: 'bearer',
    requiresApiKey: true,
    autoDiscoverModels: true,
    isLocalLoopback: false,
    suggestedCurrency: 'USD',
    suggestedModels: ['gpt-5', 'gpt-5-mini', 'gpt-4.1']
  },
  {
    id: 'anthropic',
    label: 'Anthropic',
    keyPageUrl: 'https://platform.claude.com/settings/keys',
    defaultBaseUrl: 'https://api.anthropic.com',
    defaultProtocol: 'anthropic-messages',
    supportedProtocols: ['anthropic-messages'],
    defaultAuthMode: 'x-api-key',
    requiresApiKey: true,
    autoDiscoverModels: true,
    isLocalLoopback: false,
    suggestedCurrency: 'USD',
    suggestedModels: ['claude-sonnet-4-5', 'claude-opus-4-1', 'claude-haiku-4-5']
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    keyPageUrl: 'https://aistudio.google.com/apikey',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com',
    defaultBaseUrlByProtocol: {
      'openai-chat': 'https://generativelanguage.googleapis.com/v1beta/openai'
    },
    defaultProtocol: 'gemini',
    supportedProtocols: ['gemini', 'openai-chat'],
    defaultAuthMode: 'x-goog-api-key',
    defaultAuthModeByProtocol: { 'openai-chat': 'bearer' },
    requiresApiKey: true,
    autoDiscoverModels: true,
    isLocalLoopback: false,
    suggestedCurrency: 'USD',
    suggestedModels: ['gemini-2.5-pro', 'gemini-2.5-flash']
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    keyPageUrl: 'https://openrouter.ai/settings/keys',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    defaultProtocol: 'openai-chat',
    supportedProtocols: ['openai-chat', 'anthropic-messages'],
    defaultAuthMode: 'bearer',
    requiresApiKey: true,
    autoDiscoverModels: true,
    isLocalLoopback: false,
    suggestedCurrency: 'USD',
    suggestedModels: []
  },
  {
    id: 'siliconflow',
    label: 'SiliconFlow',
    keyPageUrl: 'https://cloud.siliconflow.cn/account/ak',
    defaultBaseUrl: 'https://api.siliconflow.cn/v1',
    defaultProtocol: 'openai-chat',
    supportedProtocols: ['openai-chat', 'anthropic-messages'],
    defaultAuthMode: 'bearer',
    requiresApiKey: true,
    autoDiscoverModels: true,
    isLocalLoopback: false,
    suggestedCurrency: 'CNY',
    suggestedModels: []
  },
  {
    id: 'dashscope',
    label: 'Alibaba Qwen (DashScope)',
    keyPageUrl: 'https://bailian.console.aliyun.com/?tab=model',
    defaultBaseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultBaseUrlByProtocol: {
      'anthropic-messages': 'https://dashscope.aliyuncs.com/apps/anthropic'
    },
    defaultProtocol: 'openai-chat',
    supportedProtocols: ['openai-chat', 'anthropic-messages'],
    defaultAuthMode: 'bearer',
    defaultAuthModeByProtocol: { 'anthropic-messages': 'auto' },
    requiresApiKey: true,
    autoDiscoverModels: true,
    isLocalLoopback: false,
    suggestedCurrency: 'CNY',
    suggestedModels: ['qwen3-coder-plus', 'qwen-plus', 'qwen-max']
  },
  {
    id: 'zhipu',
    label: 'Zhipu GLM',
    keyPageUrl: 'https://bigmodel.cn/usercenter/proj-mgmt/apikeys',
    defaultBaseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultBaseUrlByProtocol: {
      'anthropic-messages': 'https://open.bigmodel.cn/api/anthropic'
    },
    defaultProtocol: 'openai-chat',
    supportedProtocols: ['openai-chat', 'anthropic-messages'],
    defaultAuthMode: 'bearer',
    defaultAuthModeByProtocol: { 'anthropic-messages': 'auto' },
    requiresApiKey: true,
    autoDiscoverModels: false,
    isLocalLoopback: false,
    suggestedCurrency: 'CNY',
    suggestedModels: ['glm-4.6', 'glm-4.5-air']
  },
  {
    id: 'moonshot',
    label: 'Moonshot Kimi',
    keyPageUrl: 'https://platform.moonshot.cn/console/api-keys',
    defaultBaseUrl: 'https://api.moonshot.cn/v1',
    defaultBaseUrlByProtocol: {
      'anthropic-messages': 'https://api.moonshot.cn/anthropic'
    },
    defaultProtocol: 'openai-chat',
    supportedProtocols: ['openai-chat', 'anthropic-messages'],
    defaultAuthMode: 'bearer',
    defaultAuthModeByProtocol: { 'anthropic-messages': 'auto' },
    requiresApiKey: true,
    autoDiscoverModels: true,
    isLocalLoopback: false,
    suggestedCurrency: 'CNY',
    suggestedModels: ['kimi-k2-0905-preview']
  },
  {
    id: 'minimax',
    label: 'MiniMax',
    keyPageUrl: 'https://platform.minimaxi.com/user-center/basic-information/interface-key',
    defaultBaseUrl: 'https://api.minimaxi.com/v1',
    defaultBaseUrlByProtocol: {
      'anthropic-messages': 'https://api.minimaxi.com/anthropic'
    },
    defaultProtocol: 'openai-chat',
    supportedProtocols: ['openai-chat', 'anthropic-messages'],
    defaultAuthMode: 'bearer',
    defaultAuthModeByProtocol: { 'anthropic-messages': 'auto' },
    requiresApiKey: true,
    autoDiscoverModels: false,
    isLocalLoopback: false,
    suggestedCurrency: 'CNY',
    suggestedModels: ['MiniMax-M1']
  },
  {
    id: 'volcengine',
    label: 'Volcengine Ark',
    keyPageUrl: 'https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey',
    defaultBaseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    defaultProtocol: 'openai-chat',
    supportedProtocols: ['openai-chat', 'openai-responses'],
    defaultAuthMode: 'bearer',
    requiresApiKey: true,
    autoDiscoverModels: true,
    isLocalLoopback: false,
    suggestedCurrency: 'CNY',
    suggestedModels: []
  },
  {
    id: 'ollama',
    label: 'Ollama / LM Studio / vLLM',
    defaultBaseUrl: 'http://127.0.0.1:11434/v1',
    defaultProtocol: 'openai-chat',
    supportedProtocols: ['openai-chat', 'anthropic-messages'],
    defaultAuthMode: 'none',
    requiresApiKey: false,
    autoDiscoverModels: true,
    isLocalLoopback: true,
    suggestedCurrency: 'USD',
    suggestedModels: []
  },
  {
    id: 'custom',
    label: 'Custom Endpoint',
    defaultBaseUrl: '',
    defaultProtocol: 'openai-chat',
    supportedProtocols: ['openai-chat', 'anthropic-messages', 'openai-responses', 'gemini'],
    defaultAuthMode: 'auto',
    requiresApiKey: true,
    autoDiscoverModels: true,
    isLocalLoopback: false,
    suggestedCurrency: 'USD',
    suggestedModels: []
  }
] as const

export function getModelFabricPreset(id: ModelFabricPresetId): ModelFabricPreset {
  return MODEL_FABRIC_PRESETS.find((preset) => preset.id === id) ?? MODEL_FABRIC_PRESETS.at(-1)!
}

/** Resolves the protocol-specific default base URL and auth mode for a preset. */
export function resolvePresetProtocolDefaults(
  preset: ModelFabricPreset,
  protocol: ModelFabricProtocol
): { baseUrl: string; authHeaderMode: ModelFabricAuthMode } {
  return {
    baseUrl: preset.defaultBaseUrlByProtocol?.[protocol] ?? preset.defaultBaseUrl,
    authHeaderMode: preset.defaultAuthModeByProtocol?.[protocol] ?? preset.defaultAuthMode
  }
}
