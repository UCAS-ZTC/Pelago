// Inbound mobile voice message preprocessor for Feishu & Telegram (download -> STT -> echo -> route).
import type { ImBridgeVoiceConfig } from '../../shared/im-bridge/im-bridge-diagnostics-schemas'
import { sliceAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'
import { scrubDirectToolText } from '../pelago-direct/pelago-direct-output-sanitizer'
import type { ImBridgeChannelTransports } from './im-bridge-channel-transports'
import type { ImBridgeLocale } from './im-bridge-i18n'
import { parseImSlashCommand, type ImInboundMessage } from './im-bridge-inbound-types'
import { findReadyLocalSpeechModel } from './im-bridge-local-stt'
import {
  IM_VOICE_MAX_BYTES,
  IM_VOICE_MAX_DURATION_SEC,
  imVoiceCopy,
  resolveImVoiceTranscriptionTargets,
  transcribeImVoiceBuffer,
  type ImVoiceTranscribeInput,
  type ImVoiceTranscribeResult,
  type ResolvedImVoiceTarget
} from './im-bridge-voice-transcription'

const GENERIC_HTTP_MIME_RE = /^(?:application|binary)\/octet-stream$/i
const VOICE_SLASH_PUNCT_RE = /^(\/[a-zA-Z][a-zA-Z0-9_-]{0,31}(?:@[a-zA-Z0-9_]+)?)[.\u3002!\uff01?\uff1f]+$/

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

  const validAudios: typeof audioAttachments = []
  const skippedNotices: string[] = []
  for (const audio of audioAttachments) {
    if (typeof audio.durationSec === 'number' && audio.durationSec > IM_VOICE_MAX_DURATION_SEC) {
      skippedNotices.push(copy.tooLong(Math.round(IM_VOICE_MAX_DURATION_SEC / 60)))
      continue
    }
    if (typeof audio.fileSize === 'number' && audio.fileSize > IM_VOICE_MAX_BYTES) {
      skippedNotices.push(copy.tooLarge(Math.round(IM_VOICE_MAX_BYTES / (1024 * 1024))))
      continue
    }
    validAudios.push(audio)
  }
  if (validAudios.length === 0) {
    await replyNotice(skippedNotices[0] ?? copy.tooLarge(Math.round(IM_VOICE_MAX_BYTES / (1024 * 1024))))
    return hasOtherContent
      ? { kind: 'passthrough', msg: { ...msg, attachments: otherAttachments } }
      : { kind: 'handled' }
  }

  // Resolve target ONCE before downloading audio so unconfigured users fail fast without double decryption.
  let resolvedTargets: ResolvedImVoiceTarget[] | undefined
  if (!deps.transcribeVoice) {
    if (deps.resolveTarget) {
      const target = await deps.resolveTarget().catch(() => null)
      if (!target) {
        await replyNotice(copy.notConfigured)
        return hasOtherContent
          ? { kind: 'passthrough', msg: { ...msg, attachments: otherAttachments } }
          : { kind: 'handled' }
      }
      resolvedTargets = [target]
    } else {
      const [cloudTargets, localModel] = await Promise.all([
        resolveImVoiceTranscriptionTargets().catch(() => []),
        findReadyLocalSpeechModel().catch(() => null)
      ])
      if (cloudTargets.length === 0 && !localModel) {
        await replyNotice(copy.notConfigured)
        return hasOtherContent
          ? { kind: 'passthrough', msg: { ...msg, attachments: otherAttachments } }
          : { kind: 'handled' }
      }
      resolvedTargets = cloudTargets
    }
  }

  const transcriber =
    deps.transcribeVoice ??
    ((i: ImVoiceTranscribeInput) =>
      transcribeImVoiceBuffer(
        i,
        resolvedTargets !== undefined ? { resolveTargets: async () => resolvedTargets } : undefined
      ))

  const transcripts: string[] = []
  let totalDurationSec = 0
  let hasDuration = false
  let lastErrorNotice: string | null = null

  for (const audio of validAudios) {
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
      lastErrorNotice = /exceeds size limit/i.test(rawMsg)
        ? copy.tooLarge(Math.round(IM_VOICE_MAX_BYTES / (1024 * 1024)))
        : copy.failed(sliceAtCodeUnitLimit(scrubDirectToolText(rawMsg, secrets), 200))
      skippedNotices.push(lastErrorNotice)
      continue
    }

    const stt = await transcriber({
      bytes: downloaded.bytes,
      fileName: downloaded.resolvedFileName || audio.fileName,
      mimeType: pickSpecificMime(downloaded.contentType, audio.mimeType),
      languageHint: deps.voiceConfig?.languageHint,
      ...(resolvedTargets && resolvedTargets.length === 1 && deps.resolveTarget
        ? { target: resolvedTargets[0] }
        : {})
    })

    if (!stt.ok) {
      if (stt.code === 'not_configured') {
        lastErrorNotice = copy.notConfigured
      } else if (stt.code === 'empty') {
        lastErrorNotice = copy.emptyTranscript
      } else if (stt.code === 'too_large') {
        lastErrorNotice = copy.tooLarge(Math.round(IM_VOICE_MAX_BYTES / (1024 * 1024)))
      } else {
        const secrets = await deps.collectSecrets().catch(() => [])
        lastErrorNotice = copy.failed(sliceAtCodeUnitLimit(scrubDirectToolText(stt.error, secrets), 220))
      }
      skippedNotices.push(lastErrorNotice)
      continue
    }

    const piece = normalizeSpokenTranscript(stt.text)
    if (!piece) {
      lastErrorNotice = copy.emptyTranscript
      skippedNotices.push(lastErrorNotice)
      continue
    }
    transcripts.push(piece)
    if (typeof audio.durationSec === 'number') {
      totalDurationSec += audio.durationSec
      hasDuration = true
    }
  }

  const transcript = transcripts.join('\n').trim()
  if (!transcript) {
    await replyNotice(lastErrorNotice ?? copy.emptyTranscript)
    return hasOtherContent
      ? { kind: 'passthrough', msg: { ...msg, attachments: otherAttachments } }
      : { kind: 'handled' }
  }

  const effectiveDuration = hasDuration ? totalDurationSec : undefined
  const echoSnippet = sliceAtCodeUnitLimit(transcript.replace(/\s+/g, ' '), 400)
  const uniqueWarnings = [...new Set(skippedNotices)]
  const echoText =
    uniqueWarnings.length > 0
      ? `${copy.transcriptEcho(effectiveDuration, echoSnippet)}\n${uniqueWarnings[0]!}`
      : copy.transcriptEcho(effectiveDuration, echoSnippet)
  await replyNotice(echoText)

  const existingCaption = msg.text.trim()
  // Prevent a slash-command caption from swallowing spoken text as invalid command arguments.
  const combinedText = !existingCaption
    ? transcript
    : parseImSlashCommand(existingCaption)
      ? `${transcript}\n${existingCaption}`
      : `${existingCaption}\n${transcript}`
  const voiceChatPrefix = copy.transcriptEcho(effectiveDuration, '').trim()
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
