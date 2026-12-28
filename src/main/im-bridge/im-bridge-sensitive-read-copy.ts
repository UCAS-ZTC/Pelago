// IM card wording for protected-file reads, which are filed under the vault-proxy action but call no external service.
import type { ImBridgeLocale } from './im-bridge-i18n'

type SensitiveReadCopy = { action: string; summary: (path: string) => string; warning: string }

const COPY: Record<ImBridgeLocale, SensitiveReadCopy> = {
  en: {
    action: 'Read protected file',
    summary: (path) => `Wants to read the protected file ${path}`,
    warning:
      '**\u26a0\ufe0f Warning**: If approved, the file content goes to the AI model this employee uses. Any password or key in it may go with it and cannot be taken back.'
  },
  zh: {
    action: '读取受保护的文件',
    summary: (path) => `想读取受保护的文件 ${path}`,
    warning:
      '**\u26a0\ufe0f 风险提示**：批准后，文件内容会交给该员工使用的 AI 模型。文件里如果有密码或密钥，也可能一并交出，之后无法收回。'
  },
  'zh-Hant': {
    action: '讀取受保護的檔案',
    summary: (path) => `想讀取受保護的檔案 ${path}`,
    warning:
      '**\u26a0\ufe0f 風險提示**：核准後，檔案內容會交給該員工使用的 AI 模型。檔案裡如果有密碼或金鑰，也可能一併交出，之後無法收回。'
  }
}

export function imSensitiveReadCopy(locale: ImBridgeLocale = 'en'): SensitiveReadCopy {
  return COPY[locale] ?? COPY.en
}
