// Magic-byte audio container sniffing, WAV PCM decoding & bounded ffmpeg transcoding for IM voice.
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { extname, join } from 'node:path'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const FFMPEG_TIMEOUT_MS = 15_000
const MAX_TRANSCODED_WAV_BYTES = 24 * 1024 * 1024
const MAX_TRANSCODE_DURATION_SEC = 305

export type SniffedAudioContainer = {
  ext: string
  mime: string
  whisperNative: boolean
}

const SUPPORTED_AUDIO_MIME_BY_EXT: Readonly<Record<string, string>> = {
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.mp4': 'audio/mp4',
  '.webm': 'audio/webm',
  '.flac': 'audio/flac',
  '.aac': 'audio/aac',
  '.amr': 'audio/amr'
}

function startsWithAscii(bytes: Uint8Array, text: string, offset = 0): boolean {
  if (bytes.byteLength < offset + text.length) {
    return false
  }
  for (let i = 0; i < text.length; i += 1) {
    if (bytes[offset + i] !== text.charCodeAt(i)) {
      return false
    }
  }
  return true
}

/** Sniffs audio container format from binary magic headers so misnamed Feishu/Telegram clips upload cleanly. */
export function sniffImAudioContainer(bytes: Uint8Array): SniffedAudioContainer | null {
  if (bytes.byteLength < 4) {
    return null
  }
  if (startsWithAscii(bytes, 'OggS')) {
    return { ext: '.ogg', mime: 'audio/ogg', whisperNative: true }
  }
  if (startsWithAscii(bytes, '#!AMR-WB\n') || startsWithAscii(bytes, '#!AMR\n')) {
    return { ext: '.amr', mime: 'audio/amr', whisperNative: false }
  }
  if (startsWithAscii(bytes, 'RIFF') && startsWithAscii(bytes, 'WAVE', 8)) {
    return { ext: '.wav', mime: 'audio/wav', whisperNative: true }
  }
  if (startsWithAscii(bytes, 'fLaC')) {
    return { ext: '.flac', mime: 'audio/flac', whisperNative: true }
  }
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return { ext: '.webm', mime: 'audio/webm', whisperNative: true }
  }
  if (bytes.byteLength >= 12 && startsWithAscii(bytes, 'ftyp', 4)) {
    return { ext: '.m4a', mime: 'audio/mp4', whisperNative: true }
  }
  if (startsWithAscii(bytes, 'ID3')) {
    return { ext: '.mp3', mime: 'audio/mpeg', whisperNative: true }
  }
  if (startsWithAscii(bytes, 'ADIF')) {
    return { ext: '.aac', mime: 'audio/aac', whisperNative: false }
  }
  // ADTS AAC frame sync: 12 sync bits (0xFFF) + layer bits 00 -> (b1 & 0xF6) === 0xF0
  if (bytes[0] === 0xff && (bytes[1]! & 0xf6) === 0xf0) {
    return { ext: '.aac', mime: 'audio/aac', whisperNative: false }
  }
  // MPEG Layer I/II/III frame sync: 11 sync bits (0xFFE) with non-zero layer bits -> (b1 & 0xE0) === 0xE0 && (b1 & 0x06) !== 0
  if (bytes[0] === 0xff && (bytes[1]! & 0xe0) === 0xe0 && (bytes[1]! & 0x06) !== 0) {
    return { ext: '.mp3', mime: 'audio/mpeg', whisperNative: true }
  }
  return null
}

/** Normalizes voice upload filename & MIME, prioritizing real magic-byte sniffing over misleading filenames. */
export function normalizeImAudioUploadMeta(
  fileName: string,
  mimeType?: string | null,
  bytes?: Uint8Array
): { uploadName: string; uploadMime: string } {
  const rawExt = extname(fileName).toLowerCase()
  const baseNoExt = (rawExt ? fileName.slice(0, -rawExt.length) : fileName).trim() || 'voice-note'
  const sniffed = bytes ? sniffImAudioContainer(bytes) : null
  if (sniffed) {
    return { uploadName: `${baseNoExt}${sniffed.ext}`, uploadMime: sniffed.mime }
  }
  if (rawExt === '.oga' || rawExt === '.opus') {
    return { uploadName: `${baseNoExt}.ogg`, uploadMime: 'audio/ogg' }
  }
  if (rawExt && SUPPORTED_AUDIO_MIME_BY_EXT[rawExt]) {
    return { uploadName: `${baseNoExt}${rawExt}`, uploadMime: SUPPORTED_AUDIO_MIME_BY_EXT[rawExt]! }
  }
  const cleanMime = (mimeType ?? '').split(';')[0]?.trim().toLowerCase() ?? ''
  if (cleanMime === 'audio/amr' || cleanMime === 'audio/amr-wb') {
    return { uploadName: `${baseNoExt}.amr`, uploadMime: 'audio/amr' }
  }
  if (cleanMime === 'audio/mpeg' || cleanMime === 'audio/mp3') {
    return { uploadName: `${baseNoExt}.mp3`, uploadMime: 'audio/mpeg' }
  }
  if (cleanMime === 'audio/wav' || cleanMime === 'audio/x-wav') {
    return { uploadName: `${baseNoExt}.wav`, uploadMime: 'audio/wav' }
  }
  if (cleanMime === 'audio/mp4' || cleanMime === 'audio/m4a' || cleanMime === 'audio/x-m4a') {
    return { uploadName: `${baseNoExt}.m4a`, uploadMime: 'audio/mp4' }
  }
  if (cleanMime === 'audio/webm') {
    return { uploadName: `${baseNoExt}.webm`, uploadMime: 'audio/webm' }
  }
  if (cleanMime === 'audio/flac' || cleanMime === 'audio/x-flac') {
    return { uploadName: `${baseNoExt}.flac`, uploadMime: 'audio/flac' }
  }
  if (cleanMime === 'audio/aac') {
    return { uploadName: `${baseNoExt}.aac`, uploadMime: 'audio/aac' }
  }
  return { uploadName: `${baseNoExt}.ogg`, uploadMime: 'audio/ogg' }
}

/** Pure-JS RIFF/WAV 16-bit PCM decoder -> mono Float32Array for local on-device speech recognition. */
export function decodeWavPcm16ToMonoFloat32(
  bytes: Uint8Array
): { samples: Float32Array; sampleRate: number } | null {
  if (bytes.byteLength < 44 || !startsWithAscii(bytes, 'RIFF') || !startsWithAscii(bytes, 'WAVE', 8)) {
    return null
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let offset = 12
  let audioFormat = 0
  let numChannels = 0
  let sampleRate = 0
  let bitsPerSample = 0
  let dataStart = -1
  let dataSize = 0
  while (offset + 8 <= bytes.byteLength) {
    const id = String.fromCharCode(bytes[offset]!, bytes[offset + 1]!, bytes[offset + 2]!, bytes[offset + 3]!)
    const chunkSize = view.getUint32(offset + 4, true)
    const bodyStart = offset + 8
    if (id === 'fmt ' && chunkSize >= 16 && bodyStart + 16 <= bytes.byteLength) {
      audioFormat = view.getUint16(bodyStart, true)
      numChannels = view.getUint16(bodyStart + 2, true)
      sampleRate = view.getUint32(bodyStart + 4, true)
      bitsPerSample = view.getUint16(bodyStart + 14, true)
    } else if (id === 'data') {
      dataStart = bodyStart
      dataSize = Math.min(chunkSize, bytes.byteLength - bodyStart)
      break
    }
    offset = bodyStart + chunkSize + (chunkSize % 2)
  }
  if (audioFormat !== 1 || bitsPerSample !== 16 || numChannels < 1 || numChannels > 8 || sampleRate < 8000 || dataStart < 0) {
    return null
  }
  const frameBytes = numChannels * 2
  const frameCount = Math.floor(dataSize / frameBytes)
  if (frameCount <= 0) {
    return null
  }
  const samples = new Float32Array(frameCount)
  for (let i = 0; i < frameCount; i += 1) {
    let sum = 0
    for (let ch = 0; ch < numChannels; ch += 1) {
      sum += view.getInt16(dataStart + i * frameBytes + ch * 2, true) / 32768
    }
    samples[i] = sum / numChannels
  }
  return { samples, sampleRate }
}

/** Best-effort local ffmpeg transcoding to 16 kHz mono 16-bit WAV (no shell, magic-gated, protocol/duration/size bounded). */
export async function tryTranscodeAudioToWav(
  bytes: Uint8Array,
  inputExt: string,
  signal?: AbortSignal
): Promise<Uint8Array | null> {
  const sniffed = sniffImAudioContainer(bytes)
  if (!sniffed) {
    return null
  }
  const safeExt = /^\.[a-z0-9]{1,8}$/i.test(inputExt) ? inputExt.toLowerCase() : sniffed.ext
  let dir: string | null = null
  try {
    dir = await mkdtemp(join(tmpdir(), 'pelago-im-audio-'))
    const inPath = join(dir, `input${safeExt}`)
    const outPath = join(dir, 'output.wav')
    await writeFile(inPath, bytes)
    await execFileAsync(
      'ffmpeg',
      [
        '-nostdin',
        '-hide_banner',
        '-loglevel',
        'error',
        '-protocol_whitelist',
        'file',
        '-y',
        '-i',
        inPath,
        '-t',
        String(MAX_TRANSCODE_DURATION_SEC),
        '-ac',
        '1',
        '-ar',
        '16000',
        '-sample_fmt',
        's16',
        '-fs',
        String(MAX_TRANSCODED_WAV_BYTES),
        '-f',
        'wav',
        outPath
      ],
      { timeout: FFMPEG_TIMEOUT_MS, windowsHide: true, signal }
    )
    const wav = await readFile(outPath)
    if (wav.byteLength < 44 || wav.byteLength > MAX_TRANSCODED_WAV_BYTES) {
      return null
    }
    return new Uint8Array(wav.buffer, wav.byteOffset, wav.byteLength)
  } catch {
    return null
  } finally {
    if (dir) {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined)
    }
  }
}
