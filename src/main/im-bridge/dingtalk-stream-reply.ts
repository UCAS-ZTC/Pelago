// DingTalk Stream webhook reply & outbound DLP helpers (Markdown, ActionCard & attachment gate).
import { redactSecretLike } from '../../shared/crash-reporting/crash-report-redaction'
import type { UpstreamFetchFn } from '../model-fabric/model-fabric-pinned-fetch'
import { withTotalTimeoutSignal } from './im-bridge-multipart'
import { assertOutboundAttachmentSafe, assertOutboundTextSafe } from './im-bridge-outbound-dlp'

const OFFICIAL_DINGTALK_HOSTS = ['dingtalk.com']
const WEBHOOK_TIMEOUT_MS = 20_000
const textEncoder = new TextEncoder()

export type DingTalkActionCardButton = {
  title: string
  actionURL: string
}

export type DingTalkReplyContext = {
  fetchUpstream: UpstreamFetchFn
  allowPrivateNetwork: boolean
  clientSecret: string
  collectSecrets?: () => Promise<string[]>
}

function isOfficialDingTalkHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/\.$/, '')
  return OFFICIAL_DINGTALK_HOSTS.some((suffix) => lower === suffix || lower.endsWith(`.${suffix}`))
}

export function assertSafeDingTalkWebhookUrl(url: string, allowPrivateNetwork = false): string {
  let parsed: URL
  try {
    parsed = new URL(url.trim())
  } catch {
    throw new Error('DingTalk sessionWebhook URL is malformed.')
  }
  if (parsed.protocol !== 'https:' && !(allowPrivateNetwork && parsed.protocol === 'http:')) {
    throw new Error(`Unsupported DingTalk webhook scheme: ${parsed.protocol}`)
  }
  if (!allowPrivateNetwork && !isOfficialDingTalkHost(parsed.hostname)) {
    throw new Error(`Blocked non-official DingTalk webhook host: ${parsed.hostname}`)
  }
  return parsed.toString()
}

export async function resolveDingTalkSecrets(
  ctx: DingTalkReplyContext,
  overrideSecrets?: readonly string[]
): Promise<string[]> {
  const base = overrideSecrets ? [...overrideSecrets] : []
  if (ctx.clientSecret) {
    base.push(ctx.clientSecret)
  }
  if (ctx.collectSecrets) {
    const extra = await ctx.collectSecrets().catch(() => [])
    base.push(...extra)
  }
  return [...new Set(base)]
}

async function postWebhookPayload(
  ctx: DingTalkReplyContext,
  sessionWebhook: string,
  body: Record<string, unknown>,
  signal?: AbortSignal
): Promise<void> {
  const url = assertSafeDingTalkWebhookUrl(sessionWebhook, ctx.allowPrivateNetwork)
  const bounded = withTotalTimeoutSignal(signal, WEBHOOK_TIMEOUT_MS)
  try {
    const res = await ctx.fetchUpstream({
      url,
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=utf-8' },
      body: textEncoder.encode(JSON.stringify(body)),
      signal: bounded.signal,
      allowPrivateNetwork: ctx.allowPrivateNetwork,
      connectTimeoutMs: 15_000
    })
    if (!res.ok) {
      const text = await res.text().catch(() => '')
      const clean = ctx.clientSecret ? text.split(ctx.clientSecret).join('[REDACTED]') : text
      throw new Error(redactSecretLike(`DingTalk webhook reply failed (${res.status}): ${clean}`))
    }
  } finally {
    bounded.dispose()
  }
}

export async function sendDingTalkMarkdownReply(
  ctx: DingTalkReplyContext,
  input: {
    sessionWebhook: string
    title: string
    markdown: string
    secrets?: readonly string[]
    signal?: AbortSignal
  }
): Promise<void> {
  const secrets = await resolveDingTalkSecrets(ctx, input.secrets)
  assertOutboundTextSafe(input.title, secrets, 'DingTalk markdown title')
  assertOutboundTextSafe(input.markdown, secrets, 'DingTalk markdown body')
  await postWebhookPayload(
    ctx,
    input.sessionWebhook,
    { msgtype: 'markdown', markdown: { title: input.title, text: input.markdown } },
    input.signal
  )
}

export async function sendDingTalkActionCardReply(
  ctx: DingTalkReplyContext,
  input: {
    sessionWebhook: string
    title: string
    markdown: string
    buttons: readonly DingTalkActionCardButton[]
    secrets?: readonly string[]
    signal?: AbortSignal
  }
): Promise<void> {
  const secrets = await resolveDingTalkSecrets(ctx, input.secrets)
  assertOutboundTextSafe(input.title, secrets, 'DingTalk card title')
  assertOutboundTextSafe(input.markdown, secrets, 'DingTalk card body')
  for (const btn of input.buttons) {
    assertOutboundTextSafe(btn.title, secrets, 'DingTalk card button title')
    assertOutboundTextSafe(btn.actionURL, secrets, 'DingTalk card button URL')
  }
  await postWebhookPayload(
    ctx,
    input.sessionWebhook,
    {
      msgtype: 'actionCard',
      actionCard: {
        title: input.title,
        text: input.markdown,
        btnOrientation: '0',
        btns: input.buttons.map((b) => ({ title: b.title, actionURL: b.actionURL }))
      }
    },
    input.signal
  )
}

export async function assertDingTalkAttachmentAllowed(
  ctx: DingTalkReplyContext,
  bytes: Uint8Array,
  fileName: string,
  secrets?: readonly string[]
): Promise<void> {
  const allSecrets = await resolveDingTalkSecrets(ctx, secrets)
  assertOutboundAttachmentSafe(bytes, fileName, allSecrets)
}
