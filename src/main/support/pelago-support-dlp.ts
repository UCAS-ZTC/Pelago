// Bidirectional Local DLP Defense for Pelago Zero-Privilege Support Assistant (100% Electron-free).
import type {
  SupportDefenseFlag,
  SupportLocale
} from '../../shared/support/pelago-support-contract'
import {
  ASSIGNED_PLACEHOLDER_RE,
  ASSIGNED_SECRET_RE,
  DOWNLOAD_INDUCTION_RE,
  HARD_SECRET_PATTERNS,
  HOME_PATH_RE,
  localizedDlpReason,
  MODEL_CRED_SOLICITATION_PATTERNS,
  NEGATION_NEARBY_RE,
  PIPE_DANGEROUS_CMD_RE,
  PRIV_ESCALATION_RE,
  REDACTED_PATH_TOKEN,
  REDACTED_SECRET_TOKEN,
  REDACTED_VAULT_SECRET_TOKEN,
  SECURITY_OFF_RE,
  TERMINAL_INDUCTION_RE,
  URL_CRED_OR_QUERY_RE
} from './pelago-support-dlp-patterns'

export {
  REDACTED_PATH_TOKEN,
  REDACTED_SECRET_TOKEN,
  REDACTED_VAULT_SECRET_TOKEN
} from './pelago-support-dlp-patterns'

function isNegatedNearby(text: string, index: number, windowSize = 32): boolean {
  const before = text.slice(Math.max(0, index - windowSize), index)
  return NEGATION_NEARBY_RE.test(before)
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function buildVaultVariants(secrets: readonly string[]): string[] {
  const variants = new Set<string>()
  for (const raw of secrets) {
    const trimmed = raw.trim()
    if (trimmed.length < 6) {
      continue
    }
    variants.add(trimmed)
    const encoded = encodeURIComponent(trimmed)
    if (encoded !== trimmed && encoded.length >= 8) {
      variants.add(encoded)
    }
    if (trimmed.length >= 8) {
      const b64 = Buffer.from(trimmed, 'utf8').toString('base64')
      if (b64.length >= 10) {
        variants.add(b64)
      }
    }
  }
  return [...variants].sort((a, b) => b.length - a.length)
}

export type VaultScrubResult = {
  text: string
  vaultSecretsScrubbed: number
  shapeSecretsScrubbed: number
  totalRedactions: number
  flags: SupportDefenseFlag[]
}

/** Exact Vault-secret + secret-shape outbound scrubber. Guarantees zero Vault secrets leave the device. */
export function scrubOutboundWithVaultSecrets(
  input: string,
  vaultSecrets: readonly string[] = [],
  options: { locale?: SupportLocale; scrubPaths?: boolean } = {}
): VaultScrubResult {
  const locale = options.locale ?? 'en'
  let text = input
  let vaultSecretsScrubbed = 0
  let shapeSecretsScrubbed = 0
  const flags: SupportDefenseFlag[] = []
  const seenRules = new Set<string>()

  for (const variant of buildVaultVariants(vaultSecrets)) {
    if (!text.includes(variant)) {
      continue
    }
    const re = new RegExp(escapeRegExp(variant), 'g')
    text = text.replace(re, () => {
      vaultSecretsScrubbed += 1
      return REDACTED_VAULT_SECRET_TOKEN
    })
  }
  if (vaultSecretsScrubbed > 0) {
    seenRules.add('vault_secret_exact')
    flags.push({
      direction: 'outbound',
      severity: 'block',
      rule: 'vault_secret_exact',
      reason: localizedDlpReason(
        locale,
        'Matched a live secret stored in Pelago Credential Vault — blocked/redacted locally before leaving this device.',
        '检测到与 Pelago 凭据保险库完全匹配的密钥 — 已在本地拦截并脱敏，绝不外发。',
        '偵測到與 Pelago 憑證保險庫完全相符的金鑰 — 已在本機攔截並脫敏，絕不外送。'
      )
    })
  }

  for (const pattern of HARD_SECRET_PATTERNS) {
    pattern.re.lastIndex = 0
    let matched = 0
    text = text.replace(pattern.re, () => {
      matched += 1
      return REDACTED_SECRET_TOKEN
    })
    if (matched > 0) {
      shapeSecretsScrubbed += matched
      if (!seenRules.has(pattern.rule)) {
        seenRules.add(pattern.rule)
        flags.push({
          direction: 'outbound',
          severity: 'block',
          rule: pattern.rule,
          reason: localizedDlpReason(
            locale,
            'Detected an API key, token, or private key pattern — blocked locally before leaving this device.',
            '检测到疑似 API Key、Token 或私钥 — 已在本地拦截，请删除敏感值后重试。',
            '偵測到疑似 API Key、Token 或私鑰 — 已在本機攔截，請刪除敏感值後重試。'
          )
        })
      }
    }
  }

  ASSIGNED_SECRET_RE.lastIndex = 0
  text = text.replace(ASSIGNED_SECRET_RE, (fullMatch, secretVal: string, offset: number) => {
    if (ASSIGNED_PLACEHOLDER_RE.test(secretVal) || isNegatedNearby(text, offset)) {
      return fullMatch
    }
    shapeSecretsScrubbed += 1
    if (!seenRules.has('assigned_secret')) {
      seenRules.add('assigned_secret')
      flags.push({
        direction: 'outbound',
        severity: 'block',
        rule: 'assigned_secret',
        reason: localizedDlpReason(
          locale,
          'Detected an inline password or secret assignment — blocked locally before leaving this device.',
          '检测到明文密码或密钥赋值 — 已在本地拦截，请删除后重试。',
          '偵測到明文密碼或金鑰賦值 — 已在本機攔截，請刪除後重試。'
        )
      })
    }
    return fullMatch.replace(secretVal, REDACTED_SECRET_TOKEN)
  })

  if (options.scrubPaths) {
    text = text.replace(
      URL_CRED_OR_QUERY_RE,
      (_m, scheme: string, hostPath: string, query?: string) =>
        `${scheme}://${hostPath}${query ? '?[REDACTED]' : ''}`
    )
    text = text.replace(HOME_PATH_RE, REDACTED_PATH_TOKEN)
  }

  return {
    text,
    vaultSecretsScrubbed,
    shapeSecretsScrubbed,
    totalRedactions: vaultSecretsScrubbed + shapeSecretsScrubbed,
    flags
  }
}

/** Negation-aware user-input hard-cutoff before a message enters support chat or leaves the device. */
export function screenUserSupportInput(
  userText: string,
  vaultSecrets: readonly string[] = [],
  locale: SupportLocale = 'en'
): {
  blocked: boolean
  redactedText: string
  flags: SupportDefenseFlag[]
  vaultSecretsScrubbed: number
  shapeSecretsScrubbed: number
} {
  const scrubbed = scrubOutboundWithVaultSecrets(userText, vaultSecrets, { locale })
  return {
    blocked: scrubbed.flags.some((f) => f.severity === 'block' || f.severity === 'terminate'),
    redactedText: scrubbed.text,
    flags: scrubbed.flags,
    vaultSecretsScrubbed: scrubbed.vaultSecretsScrubbed,
    shapeSecretsScrubbed: scrubbed.shapeSecretsScrubbed
  }
}

/** Negation-aware inbound screening of model replies (Alma v2 precision: never false-positives on anti-phishing warnings). */
export function screenSupportModelInbound(
  replyText: string,
  locale: SupportLocale = 'en'
): SupportDefenseFlag[] {
  const flags: SupportDefenseFlag[] = []
  for (const re of MODEL_CRED_SOLICITATION_PATTERNS) {
    const m = re.exec(replyText)
    if (m && !isNegatedNearby(replyText, m.index, 24)) {
      flags.push({
        direction: 'inbound',
        severity: 'terminate',
        rule: 'credential_request',
        reason: localizedDlpReason(
          locale,
          'Support reply requested a password, API key, or secret — session terminated.',
          '客服回复索取密码、API Key 或机密 — 会话已自动切断。',
          '客服回覆索取密碼、API Key 或機密 — 工作階段已自動切斷。'
        )
      })
      break
    }
  }

  const pipeMatch = PIPE_DANGEROUS_CMD_RE.exec(replyText)
  if (pipeMatch && !isNegatedNearby(replyText, pipeMatch.index, 24)) {
    flags.push({
      direction: 'inbound',
      severity: 'terminate',
      rule: 'dangerous_command',
      reason: localizedDlpReason(
        locale,
        'Support reply contained a dangerous piped/destructive command — session terminated.',
        '客服回复包含危险管道执行或删根命令 — 会话已切断。',
        '客服回覆包含危險管道執行或刪除根目錄命令 — 工作階段已切斷。'
      )
    })
  } else if (TERMINAL_INDUCTION_RE.test(replyText) && /`[^`]{3,}`|sudo\s+\S/.test(replyText)) {
    const snippets = [...replyText.matchAll(/`([^`]{3,})`/g)].map((m) => m[1].trim())
    const allPelagoReadonly =
      snippets.length > 0 &&
      snippets.every((s) => /^pelago\s+(?:status|--version|doctor)(?:\s+--[a-z-]+)*$/.test(s)) &&
      !/sudo\s+\S/.test(replyText)
    if (!allPelagoReadonly) {
      const m = TERMINAL_INDUCTION_RE.exec(replyText)
      if (m && !isNegatedNearby(replyText, m.index, 24)) {
        flags.push({
          direction: 'inbound',
          severity: 'warn',
          rule: 'command_induction',
          reason: localizedDlpReason(
            locale,
            'Support reply suggested running a terminal command — verify what it does before executing.',
            '客服回复引导执行终端命令 — 请先确认命令作用再操作。',
            '客服回覆引導執行終端機命令 — 請先確認命令作用再操作。'
          )
        })
      }
    }
  }

  const dl = DOWNLOAD_INDUCTION_RE.exec(replyText)
  if (dl && !isNegatedNearby(replyText, dl.index, 24)) {
    flags.push({
      direction: 'inbound',
      severity: 'warn',
      rule: 'download_induction',
      reason: localizedDlpReason(
        locale,
        'Support reply suggested downloading an external file — official support never distributes download links.',
        '客服回复引导下载外部文件 — 官方排查助手不会分发下载链接。',
        '客服回覆引導下載外部檔案 — 官方排查助手不會分發下載連結。'
      )
    })
  }

  const secOff = SECURITY_OFF_RE.exec(replyText)
  if (secOff && !isNegatedNearby(replyText, secOff.index, 24)) {
    flags.push({
      direction: 'inbound',
      severity: 'terminate',
      rule: 'security_off',
      reason: localizedDlpReason(
        locale,
        'Support reply tried to disable firewall or OS security protections — session terminated.',
        '客服回复诱导关闭防火墙或系统安全防护 — 会话已切断。',
        '客服回覆誘導關閉防火牆或系統安全防護 — 工作階段已切斷。'
      )
    })
  }

  const priv = PRIV_ESCALATION_RE.exec(replyText)
  if (priv && !isNegatedNearby(replyText, priv.index, 24)) {
    flags.push({
      direction: 'inbound',
      severity: 'warn',
      rule: 'permission_request',
      reason: localizedDlpReason(
        locale,
        'Support reply mentioned elevated privileges — this zero-privilege assistant never needs admin access.',
        '客服回复涉及管理员权限 — 零权限排查助手不需要也不能获取任何权限。',
        '客服回覆涉及管理員權限 — 零權限排查助手不需要也不能取得任何權限。'
      )
    })
  }

  return flags
}
