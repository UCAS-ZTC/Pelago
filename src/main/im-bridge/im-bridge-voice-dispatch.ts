// Inbound mobile voice message preprocessor for Feishu & Telegram (download -> STT -> echo -> route).
import type { ImBridgeVoiceConfig } from '../../shared/im-bridge/im-bridge-diagnostics-schemas'
import { sliceAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'
import { scrubDirectToolText } from '../pelago-direct/pelago-direct-output-sanitizer'
import type { ImBridgeChannelTransports } from './im-bridge-channel-transports'
import type { ImBridgeLocale } from './im-bridge-i18n'
import { parseImSlashCommand, type ImInboundMessage } from './im-bridge-inbound-types'
import {
  IM_VOICE_MAX_BYTES,
  IM_VOICE_MAX_DURATION_SEC,
  imVoiceCopy,
  resolveImVoiceTranscriptionTarget,
  transcribeImVoiceBuffer,
  type ImVoiceTranscribeInput,
  type ImVoiceTranscribeResult,
  type ResolvedImVoiceTarget
} from './im-bridge-voice-transcription'

const GENERIC_HTTP_MIME_RE = /^(?:application|binary)\/octet-stream$/i
const VOICE_SLASH_PUNCT_RE = /^(\/[a-zA-Z][a-zA-Z0-9_-]{0,31}(?:@[a-zA-Z0-9_]+)?)[.。!！?？]+$/

function pickSpecificMime(downloadedMime: string | null | undefined, declaredMime: string | undefined): string | undefined {
  const cleanDl = (downloadedMime ?? '').split(';')[0]?.trim() ?? ''
  if (cleanDl && !GENERIC_HTTP_MIME_RE.test(cleanDl)) {
    return cleanDl
  }
  return declaredMime
}

function normalizeSpokenTranscript(raw: string): string {
  const trimmed = raw.trim()
  const punctMatch = VOICE_SLASH_PUNCT_RE.exec(trimmed)
  return punctMatch ? punctMatch[1]! : trimmed
}

export type ImVoicePreprocessorDeps = {
  transports: Pick<ImBridgeChannelTransports, 'downloadAttachment' | 'sendTextOrMarkdown'>
  voiceConfig?: ImBridgeVoiceConfig
  dmChatId: string
  locale: ImBridgeLocale
  collectSecrets: () => Promise<string[]>
  transcribeVoice?: (input: ImVoiceTranscribeInput) => Promise<ImVoiceTranscribeResult>
  resolveTarget?: () => Promise<ResolvedImVoiceTarget | null>
}

export type ImVoicePreprocessOutcome =
  | { kind: 'passthrough'; msg: ImInboundMessage; voiceChatPrefix?: string }
  | { kind: 'handled' }

export async function preprocessInboundImVoice(
  deps: ImVoicePreprocessorDeps,
  msg: ImInboundMessage
): Promise<ImVoicePreprocessOutcome> {
  const allAttachments = msg.attachments ?? []
  const audioAttachments = allAttachments.filter((a) => a.kind === 'audio')
  if (audioAttachments.length === 0) {
    return { kind: 'passthrough', msg }
  }
  const otherAttachments = allAttachments.filter((a) => a.kind !== 'audio')
  const hasOtherContent = msg.text.trim().length > 0 || otherAttachments.length > 0
  const copy = imVoiceCopy(deps.locale)

  const replyNotice = async (text: string): Promise<void> => {
    await deps.transports
      .sendTextOrMarkdown({
        channel: msg.channel,
        dmChatId: deps.dmChatId,
        replyToMessageId: msg.messageId,
        text
      })
      .catch(() => undefined)
  }

  if (deps.voiceConfig?.enabled === false) {
    await replyNotice(copy.disabled)
    return hasOtherContent
      ? { kind: 'passthrough', msg: { ...msg, attachments: otherAttachments } }
      : { kind: 'handled' }
  }

  const audio = audioAttachments[0]!
  if (typeof audio.durationSec === 'number' && audio.durationSec > IM_VOICE_MAX_DURATION_SEC) {
    await replyNotice(copy.tooLong(Math.round(IM_VOICE_MAX_DURATION_SEC / 60)))
    return hasOtherContent
      ? { kind: 'passthrough', msg: { ...msg, attachments: otherAttachments } }
      : { kind: 'handled' }
  }
  if (typeof audio.fileSize === 'number' && audio.fileSize > IM_VOICE_MAX_BYTES) {
    await replyNotice(copy.tooLarge(Math.round(IM_VOICE_MAX_BYTES / (1024 * 1024))))
    return hasOtherContent
      ? { kind: 'passthrough', msg: { ...msg, attachments: otherAttachments } }
      : { kind: 'handled' }
  }

  // Resolve target ONCE before downloading audio so unconfigured users fail fast without double decryption.
  let resolvedTarget: ResolvedImVoiceTarget | undefined
  if (!deps.transcribeVoice) {
    const target = await (deps.resolveTarget ?? resolveImVoiceTranscriptionTarget)().catch(() => null)
    if (!target) {
      await replyNotice(copy.notConfigured)
      return hasOtherContent
        ? { kind: 'passthrough', msg: { ...msg, attachments: otherAttachments } }
        : { kind: 'handled' }
    }
    resolvedTarget = target
  }

  let downloaded: { bytes: Uint8Array; contentType: string | null; resolvedFileName?: string }
  try {
    downloaded = await deps.transports.downloadAttachment({
      channel: msg.channel,
      messageId: msg.messageId,
      attachment: audio,
      maxBytes: IM_VOICE_MAX_BYTES
    })
  } catch (err) {
    const secrets = await deps.collectSecrets().catch(() => [])
    const rawMsg = err instanceof Error ? err.message : String(err)
    await replyNotice(
      /exceeds size limit/i.test(rawMsg)
        ? copy.tooLarge(Math.round(IM_VOICE_MAX_BYTES / (1024 * 1024)))
        : copy.failed(sliceAtCodeUnitLimit(scrubDirectToolText(rawMsg, secrets), 200))
    )
    return hasOtherContent
      ? { kind: 'passthrough', msg: { ...msg, attachments: otherAttachments } }
      : { kind: 'handled' }
  }

  const transcriber = deps.transcribeVoice ?? ((i: ImVoiceTranscribeInput) => transcribeImVoiceBuffer(i))
  const stt = await transcriber({
    bytes: downloaded.bytes,
    fileName: downloaded.resolvedFileName || audio.fileName,
    mimeType: pickSpecificMime(downloaded.contentType, audio.mimeType),
    languageHint: deps.voiceConfig?.languageHint,
    ...(resolvedTarget ? { target: resolvedTarget } : {})
  })

  if (!stt.ok) {
    if (stt.code === 'not_configured') {
      await replyNotice(copy.notConfigured)
    } else if (stt.code === 'empty') {
      await replyNotice(copy.emptyTranscript)
    } else if (stt.code === 'too_large') {
      await replyNotice(copy.tooLarge(Math.round(IM_VOICE_MAX_BYTES / (1024 * 1024))))
    } else {
      const secrets = await deps.collectSecrets().catch(() => [])
      await replyNotice(copy.failed(sliceAtCodeUnitLimit(scrubDirectToolText(stt.error, secrets), 220)))
    }
    return hasOtherContent
      ? { kind: 'passthrough', msg: { ...msg, attachments: otherAttachments } }
      : { kind: 'handled' }
  }

  const transcript = normalizeSpokenTranscript(stt.text)
  if (!transcript) {
    await replyNotice(copy.emptyTranscript)
    return hasOtherContent
      ? { kind: 'passthrough', msg: { ...msg, attachments: otherAttachments } }
      : { kind: 'handled' }
  }

  const echoSnippet = sliceAtCodeUnitLimit(transcript.replace(/\s+/g, ' '), 400)
  await replyNotice(copy.transcriptEcho(audio.durationSec, echoSnippet))

  const existingCaption = msg.text.trim()
  // Prevent a slash-command caption from swallowing spoken text as invalid command arguments.
  const combinedText = !existingCaption
    ? transcript
    : parseImSlashCommand(existingCaption)
      ? `${transcript}\n${existingCaption}`
      : `${existingCaption}\n${transcript}`
  const voiceChatPrefix = copy.transcriptEcho(audio.durationSec, '').trim()
  return {
    kind: 'passthrough',
    voiceChatPrefix,
    msg: {
      ...msg,
      text: combinedText,
      ...(otherAttachments.length > 0 ? { attachments: otherAttachments } : { attachments: undefined })
    }
  }
}
