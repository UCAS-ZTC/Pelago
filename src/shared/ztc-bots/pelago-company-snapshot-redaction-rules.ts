// Rule tables for `.pelago.json` and `.pelago-pipeline.json` secret scanning, identifier exemptions, and max-length caps.
import type { PelagoSnapshotSecretKind } from './pelago-company-snapshot-redaction'

export type SecretRule = {
  kind: PelagoSnapshotSecretKind
  pattern: RegExp
  redact: (m: string) => string
}

export const REGEX_SECRET_RULES: readonly SecretRule[] = [
  {
    kind: 'api_key',
    pattern:
      /\b(?:sk-(?:ant-|proj-)?[A-Za-z0-9_-]{16,}|sk_(?:live|test)_[A-Za-z0-9]{16,}|plg_a2a_[0-9a-f]{24,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{16,}|npm_[A-Za-z0-9]{20,}|hf_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|xapp-\d-[A-Za-z0-9-]{16,}|AIza[0-9A-Za-z_-]{20,}|AKIA[0-9A-Z]{16}|cli_(?=[A-Za-z0-9]*\d)[A-Za-z0-9]{16,})\b/gi,
    redact: () => '[REDACTED_SECRET]'
  },
  {
    kind: 'api_key',
    // Catches bare Telegram tokens AND `/bot<token>/` Bot API URLs, including `-`-terminated and 35+ char tokens.
    pattern:
      /(?<=^|[^A-Za-z0-9_]|(?<![A-Za-z0-9_])bot)\d{6,15}:[A-Za-z0-9_-]{35,}(?![A-Za-z0-9_-])/g,
    redact: () => '[REDACTED_SECRET]'
  },
  {
    kind: 'api_key',
    pattern:
      /\b(?:x-api-key|x-webhook-secret|[A-Z0-9_]{2,40}_(?:API_KEY|SECRET|TOKEN))(\s*[:=]\s*["']?)(?!\[REDACTED_SECRET\])[A-Za-z0-9._~+/=-]{8,}(["']?)/gi,
    redact: (match) => `${match.slice(0, match.search(/[:=]/) + 1)} [REDACTED_SECRET]`
  },
  {
    kind: 'bearer_token',
    pattern: /\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{12,}/gi,
    redact: (match) => `${match.slice(0, match.search(/\s/))} [REDACTED_SECRET]`
  },
  {
    kind: 'bearer_token',
    pattern: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
    redact: () => '[REDACTED_SECRET]'
  },
  {
    kind: 'webhook_url',
    // Strictly linear host/query prefixes prevent O(N^2) backtracking on repeated `https://` strings.
    pattern:
      /\bhttps?:\/\/(?:[^\s"'<>/@]+@)?(?:hooks\.slack\.com\/services\/[^\s"'<>]+|discord(?:app)?\.com\/api\/webhooks\/[^\s"'<>]+|open\.(?:feishu|larksuite)\.com\/open-apis\/bot\/v2\/hook\/[^\s"'<>]+|oapi\.dingtalk\.com\/robot\/send\?[^\s"'<>/?#]*access_token=[^\s"'<>]+|[a-z0-9.-]*webhook\.office\.com\/webhookb2\/[^\s"'<>]+)/gi,
    redact: () => 'https://[REDACTED_WEBHOOK]'
  },
  {
    kind: 'webhook_url',
    pattern:
      /([?&](?:token|api_key|apikey|access_token|secret|webhook_secret|key)=)(?!\[REDACTED\]|\$\{vault:)[^&#\s"'<>]{6,}/gi,
    redact: (match) => `${match.slice(0, match.indexOf('=') + 1)}[REDACTED]`
  },
  {
    kind: 'credentialed_url',
    pattern: /\b(https?|wss?|ftp):\/\/[^/\s:@]+:[^/\s@]+@/gi,
    redact: (match) => `${match.slice(0, match.indexOf('://'))}://[REDACTED]@`
  },
  {
    kind: 'home_path',
    pattern:
      /(?:[A-Za-z]:[\\/]Users[\\/][^\\/\s"'`<>|]+|\\\\wsl(?:\.localhost|\$)\\[^\\/\s"'`<>|]+\\home\\[^\\/\s"'`<>|]+|\/mnt\/[A-Za-z]\/Users\/[^/\s"'`<>|]+|\/(?:Users|home)\/[^/\s"'`<>|]+)/g,
    redact: () => '<HOME>'
  }
]

export const MASK_BY_KIND: Partial<Record<PelagoSnapshotSecretKind, string>> = {
  private_key: '-----BEGIN …PRIVATE KEY-----',
  home_path: '<HOME>/…',
  webhook_url: 'https://…[webhook-token]',
  credentialed_url: 'scheme://***:***@'
}

export const STRICT_IDENTIFIER_PATH =
  /(?:^departments\[\d+\]\.(?:deptId|parentDeptId|headBotId)$|^groupMeta\[\d+\]\.(?:groupId|departmentId|kind|leaderBotId)$|^sharedTopics\[\d+\]\.name$|^sharedSkills\[\d+\]\.(?:skillName|relativePath)$|^skillAudiences\[\d+\]\.(?:skillName|departmentIds\[\d+\]|employeeIds\[\d+\])$|^bots\[\d+\]\.(?:snapshotBotId|agent|role|departmentId|permissionMode|modelFabric\.(?:providerId|modelId))$|^eventRules\[\d+\]\.(?:id|eventTypes\[\d+\]|routes\[\d+\]\.id|routes\[\d+\]\.action\.(?:eventType|emitResultEventType))$|^modelFabricProviders\[\d+\]\.(?:id|baseUrl)$|^modelFabricRouteGroups\[\d+\]\.(?:id|targets\[\d+\]\.providerId)$|^a2aPeers\[\d+\]\.(?:peerId|cardUrl|endpointUrl)$|^pipelines\[\d+\]\.(?:pipelineId|ownerBotId|schedule\.(?:cron|timezone))$|^pipelines\[\d+\]\.rootNode(?:\.(?:steps|branches|body|thenSteps|elseSteps)\[\d+\])*\.(?:id|pipelineId|peerId|outputKey)$|^(?:companyModelPolicy|(?:departments|bots)\[\d+\]\.modelPolicy)\.(?:tierChains|specialtyChains)\.[^.[]+\[\d+\]\.providerId$)/

const PIPELINE_NODE_PREFIX =
  'pipelines\\[\\d+\\]\\.rootNode(?:\\.(?:steps|branches|body|thenSteps|elseSteps)\\[\\d+\\])*'

export const MAX_LEN_RULES: readonly [RegExp, number][] = [
  [/^orgTerminology\.chiefShortLabel$/, 12],
  [/^bots\[\d+\]\.level$/, 16],
  [
    /^(?:orgTerminology\.(?:chiefLabel|leadLabel|memberLabel|departmentLabel|squadLabel)|departments\[\d+\]\.kindLabel|groupMeta\[\d+\]\.customKindLabel)$/,
    24
  ],
  [
    new RegExp(
      `^(?:orgTerminology\\.ownerLabel|eventRules\\[\\d+\\]\\.routes\\[\\d+\\]\\.action\\.(?:statusTemplate|tags\\[\\d+\\])|${PIPELINE_NODE_PREFIX}\\.sinks\\[\\d+\\]\\.(?:statusTemplate|tags\\[\\d+\\]))$`
    ),
    40
  ],
  [
    /^(?:orgTerminology\.companyName|departments\[\d+\]\.(?:name|headBotName)|bots\[\d+\]\.(?:name|title|managerName)|groupMeta\[\d+\]\.leaderBotName)$/,
    48
  ],
  [
    new RegExp(
      `(?:\\.effort$|^${PIPELINE_NODE_PREFIX}\\.(?:sinks\\[\\d+\\]\\.(?:blockId|seriesId)|extractConfig\\.classes\\[\\d+\\])$)`
    ),
    64
  ],
  [
    new RegExp(
      `^(?:eventRules\\[\\d+\\]\\.routes\\[\\d+\\]\\.action\\.(?:cardId|seriesName)|modelFabricProviders\\[\\d+\\]\\.(?:label|models\\[\\d+\\]\\.displayName)|modelFabricRouteGroups\\[\\d+\\]\\.label|${PIPELINE_NODE_PREFIX}\\.sinks\\[\\d+\\]\\.(?:cardId|seriesName))$`
    ),
    80
  ],
  [/^(?:a2aPeers\[\d+\]\.name|groupMeta\[\d+\]\.groupName)$/, 100],
  [
    new RegExp(
      `^(?:modelCatalogOverrides\\[\\d+\\]\\.note|eventRules\\[\\d+\\]\\.name|pipelines\\[\\d+\\]\\.name|eventRules\\[\\d+\\]\\.routes\\[\\d+\\]\\.(?:name|action\\.(?:botId|ownerBotId|automationId))|${PIPELINE_NODE_PREFIX}\\.(?:title|botTarget|escalateBotTarget|skillId|sinks\\[\\d+\\]\\.(?:ownerBotId|botId|departmentId)|gate\\.requiredKeys\\[\\d+\\]))$`
    ),
    120
  ],
  [
    new RegExp(
      `^(?:eventRules\\[\\d+\\]\\.routes\\[\\d+\\]\\.action\\.titleTemplate|${PIPELINE_NODE_PREFIX}\\.(?:modelSpec|gate\\.title|sinks\\[\\d+\\]\\.(?:titleTemplate|xTemplate|yPath)))$`
    ),
    160
  ],
  [
    new RegExp(
      `^(?:eventRules\\[\\d+\\]\\.routes\\[\\d+\\]\\.action\\.(?:subtitleTemplate|subjectTemplate)|${PIPELINE_NODE_PREFIX}\\.sinks\\[\\d+\\]\\.subtitleTemplate)$`
    ),
    240
  ],
  [
    /^(?:modelCatalogOverrides\[\d+\]\.pattern|modelFabricProviders\[\d+\]\.models\[\d+\]\.id|modelFabricRouteGroups\[\d+\]\.targets\[\d+\]\.modelId)$/,
    256
  ],
  [
    new RegExp(
      `^(?:(?:eventRules|pipelines)\\[\\d+\\]\\.description|groupMeta\\[\\d+\\]\\.purpose|eventRules\\[\\d+\\]\\.routes\\[\\d+\\]\\.action\\.cwd|${PIPELINE_NODE_PREFIX}\\.gate\\.cwd)$`
    ),
    500
  ],
  [/\.model$/, 512],
  [new RegExp(`^${PIPELINE_NODE_PREFIX}\\.sinks\\[\\d+\\]\\.pathTemplate$`), 512],
  [
    new RegExp(
      `^${PIPELINE_NODE_PREFIX}\\.(?:extractConfig\\.filePathTemplate|verifyAgainstSourcePathTemplate)$`
    ),
    1_024
  ],
  [
    new RegExp(
      `^(?:eventRules\\[\\d+\\]\\.routes\\[\\d+\\]\\.action\\.command|${PIPELINE_NODE_PREFIX}\\.(?:gate\\.(?:command|promptTemplate)|sinks\\[\\d+\\]\\.factTemplate))$`
    ),
    2_000
  ],
  [
    new RegExp(
      `^(?:departments\\[\\d+\\]\\.charter|eventRules\\[\\d+\\]\\.routes\\[\\d+\\]\\.action\\.messageTemplate|${PIPELINE_NODE_PREFIX}\\.(?:feedbackTemplate|extractConfig\\.instructions|sinks\\[\\d+\\]\\.messageTemplate))$`
    ),
    4_000
  ],
  [/^eventRules\[\d+\]\.routes\[\d+\]\.action\.promptTemplate$/, 8_000],
  [new RegExp(`^${PIPELINE_NODE_PREFIX}\\.promptTemplate$`), 12_000],
  [new RegExp(`^${PIPELINE_NODE_PREFIX}\\.extractConfig\\.textTemplate$`), 16_000],
  [
    new RegExp(
      `^(?:eventRules\\[\\d+\\]\\.routes\\[\\d+\\]\\.action\\.markdownTemplate|${PIPELINE_NODE_PREFIX}\\.sinks\\[\\d+\\]\\.(?:markdownTemplate|contentTemplate))$`
    ),
    20_000
  ],
  [/^bots\[\d+\]\.(?:soul|memory)$/, 50_000],
  [/^(?:shared(?:Soul|Memory)|sharedSkills\[\d+\]\.content)$/, 100_000],
  [/^departments\[\d+\]\.memory$/, 120_000],
  [/^sharedTopics\[\d+\]\.content$/, 200_000]
]

const UNTRUSTED_MAP_FIELD_RE = new RegExp(
  `^(?:pipelines\\[\\d+\\]\\.(?:defaultState|schedule\\.input)|${PIPELINE_NODE_PREFIX}\\.inputTemplate)\\.`
)
const SECRET_OBJECT_KEY_RE =
  /(?:api[-_]?key|secret|token|password|passwd|authorization|webhook[-_]?secret|private[-_]?key)$/i
const PURE_TEMPLATE_EXPR_RE = /^\{\{[A-Za-z0-9_.\- ]+\}\}$/
const PURE_VAULT_REF_EXPR_RE =
  /^(?:(?:Bearer|Basic)\s+)?\$\{vault:[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}(?::(?:secret|secondary|login))?\}$/i

/** True when `fieldPath` lies inside an untrusted map (`defaultState`/`schedule.input`/`inputTemplate`) under a secret-named key. */
export function isSecretMapLeafValue(fieldPath: string, keyName: string, value: string): boolean {
  if (!keyName || !UNTRUSTED_MAP_FIELD_RE.test(fieldPath) || !SECRET_OBJECT_KEY_RE.test(keyName)) {
    return false
  }
  const trimmed = value.trim()
  return (
    trimmed.length > 0 &&
    trimmed !== '[REDACTED_SECRET]' &&
    !PURE_TEMPLATE_EXPR_RE.test(trimmed) &&
    !PURE_VAULT_REF_EXPR_RE.test(trimmed)
  )
}
