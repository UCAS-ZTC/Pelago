// Trilingual ('en' | 'zh' | 'zh-Hant') user-facing copy for IM Bridge mobile voice commands.
import type { ImBridgeLocale } from './im-bridge-i18n'

export type ImVoiceCopy = {
  disabled: string
  notConfigured: string
  tooLarge: (maxMb: number) => string
  tooLong: (maxMin: number) => string
  emptyTranscript: string
  failed: (detail: string) => string
  transcriptEcho: (durationSec: number | undefined, transcript: string) => string
}

const VOICE_COPY: Record<ImBridgeLocale, ImVoiceCopy> = {
  en: {
    disabled:
      'Voice commands are currently disabled in Pelago IM Bridge. Enable them in Pelago Desktop (Automations → Integrations → IM Channels → Mobile Voice Commands).',
    notConfigured:
      'Voice transcription is not configured yet. Configure a speech engine in Pelago Desktop (Settings → Voice) or enable a Whisper/SenseVoice/ASR model in Model Routing Center, then resend your voice note.',
    tooLarge: (mb) => `Voice note exceeds the ${mb} MB limit. Please send a shorter voice message.`,
    tooLong: (min) => `Voice note exceeds the ${min}-minute limit. Please split it into shorter clips.`,
    emptyTranscript:
      'Could not recognize any speech in this voice message. Please try speaking closer to the mic or send text.',
    failed: (d) => `Voice transcription failed: ${d}`,
    transcriptEcho: (sec, text) => (sec ? `🎤 [Voice · ${sec}s] ${text}` : `🎤 [Voice] ${text}`)
  },
  zh: {
    disabled:
      '当前已在 IM 通道关闭语音指令。请在 Pelago 桌面端「自动化 → 集成 → IM 通道 → 移动端语音指令」中重新开启。',
    notConfigured:
      '尚未配置语音转写引擎，暂时无法识别语音消息。请在 Pelago 桌面端「设置 → 语音」配置本地/兼容 OpenAI 语音服务，或在「模型路由中心」启用含 Whisper / SenseVoice / Fun-ASR 模型的服务商后重试。',
    tooLarge: (mb) => `语音文件超过 ${mb} MB 上限，请发送更短的语音消息。`,
    tooLong: (min) => `语音时长超过 ${min} 分钟上限，请分段发送语音。`,
    emptyTranscript: '未能从该语音中识别出有效文字，请靠近麦克风重说或改发文字。',
    failed: (d) => `语音转写失败：${d}`,
    transcriptEcho: (sec, text) => (sec ? `🎤 [语音转写 · ${sec}s] ${text}` : `🎤 [语音转写] ${text}`)
  },
  'zh-Hant': {
    disabled:
      '目前已於 IM 通道關閉語音指令。請在 Pelago 桌面端「自動化 → 整合 → IM 通道 → 行動端語音指令」重新開啟。',
    notConfigured:
      '尚未設定語音轉寫引擎，暫時無法辨識語音訊息。請在 Pelago 桌面端「設定 → 語音」設定本機/相容 OpenAI 語音服務，或在「模型路由中心」啟用含 Whisper / SenseVoice / Fun-ASR 模型的服務商後重試。',
    tooLarge: (mb) => `語音檔案超過 ${mb} MB 上限，請傳送較短的語音訊息。`,
    tooLong: (min) => `語音時長超過 ${min} 分鐘上限，請分段傳送語音。`,
    emptyTranscript: '未能從該語音中辨識出有效文字，請靠近麥克風重說或改傳文字。',
    failed: (d) => `語音轉寫失敗：${d}`,
    transcriptEcho: (sec, text) => (sec ? `🎤 [語音轉寫 · ${sec}s] ${text}` : `🎤 [語音轉寫] ${text}`)
  }
}

export const imVoiceCopy = (locale: ImBridgeLocale = 'en'): ImVoiceCopy =>
  VOICE_COPY[locale] ?? VOICE_COPY.en
