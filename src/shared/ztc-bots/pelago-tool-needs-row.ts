// The one line a chat shows when an employee wanted a connected tool that is not there, or when one it used stopped
// working: which tool, why, and what helps. The same row in every engine's chat.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import type { NativeChatTextBlock } from '../native-chat/native-chat-types'
import { PELAGO_COMPANY_TOOL_PROBLEMS, type PelagoCompanyToolProblem } from './pelago-company-tool'
import type { PelagoDigestLocale } from './pelago-operating-digest-rpc'

export const TOOL_NEEDS_FRAME_KIND = 'pelago-tool-needs.v1'

/** `starting`: nothing is wrong, it is not ready yet. */
export type PelagoToolNeed = PelagoCompanyToolProblem | 'starting'

export const PelagoToolNeedsSchema = lazyZodSchema(() =>
  z.object({
    /** In this computer's list; null for a tool of the employee alone. */
    serverId: z.string().min(1).max(200).nullable(),
    name: z.string().min(1).max(200),
    need: z.enum([...PELAGO_COMPANY_TOOL_PROBLEMS, 'starting']),
    detail: z.string().max(300).optional()
  })
)
export type PelagoToolNeeds = z.infer<typeof PelagoToolNeedsSchema>

export function readToolNeeds(block: Pick<NativeChatTextBlock, 'providerFrame'>): PelagoToolNeeds | null {
  const frame = block.providerFrame
  if (frame?.provider !== 'orca' || frame.kind !== TOOL_NEEDS_FRAME_KIND || frame.payload.truncated) {
    return null
  }
  try {
    return PelagoToolNeedsSchema.safeParse(JSON.parse(frame.payload.head)).data ?? null
  } catch {
    return null
  }
}

type Say = (name: string, detail: string) => string
type Words = Readonly<Record<PelagoToolNeed, Say>>

/** What a place that cannot draw the row reads, such as an exported chat. The window says it in its own words. */
const TEXT: Readonly<Record<PelagoDigestLocale, Words>> = {
  zh: {
    starting: (name) => `${name} 还在启动，稍后自动接上`,
    sign_in_needed: (name) => `${name} 需要登录`,
    not_running: (name) => `${name} 没有打开，打开后会自动接上`,
    secret_missing: (name) => `${name} 还没有填密钥`,
    secret_refused: (name) => `${name} 不接受现在的密钥`,
    unreachable: (name) => `${name} 连不上`,
    timed_out: (name) => `${name} 没有及时回应`,
    identity_changed: (name) => `${name} 的服务器换了身份`,
    does_not_start: (name, detail) => `${name} 启动不了${detail && `：${detail}`}`,
    other: (name, detail) => `${name} 用不了${detail && `：${detail}`}`
  },
  'zh-Hant': {
    starting: (name) => `${name} 還在啟動，稍後自動接上`,
    sign_in_needed: (name) => `${name} 需要登入`,
    not_running: (name) => `${name} 沒有開啟，開啟後會自動接上`,
    secret_missing: (name) => `${name} 還沒有填金鑰`,
    secret_refused: (name) => `${name} 不接受現在的金鑰`,
    unreachable: (name) => `${name} 連不上`,
    timed_out: (name) => `${name} 沒有及時回應`,
    identity_changed: (name) => `${name} 的伺服器換了身分`,
    does_not_start: (name, detail) => `${name} 啟動不了${detail && `：${detail}`}`,
    other: (name, detail) => `${name} 用不了${detail && `：${detail}`}`
  },
  en: {
    starting: (name) => `${name} is still starting and connects by itself`,
    sign_in_needed: (name) => `${name} needs you to sign in`,
    not_running: (name) => `${name} is not open. Open it and it connects by itself`,
    secret_missing: (name) => `${name} has no key yet`,
    secret_refused: (name) => `${name} does not accept its key`,
    unreachable: (name) => `${name} cannot be reached`,
    timed_out: (name) => `${name} did not answer in time`,
    identity_changed: (name) => `Another server answers for ${name} than before`,
    does_not_start: (name, detail) => `${name} does not start${detail && `: ${detail}`}`,
    other: (name, detail) => `${name} does not work${detail && `: ${detail}`}`
  }
}

export const toolNeedsText = ({ name, need, detail }: PelagoToolNeeds, locale: PelagoDigestLocale): string =>
  TEXT[locale][need](name, detail ?? '')
