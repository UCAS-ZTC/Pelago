// Contextual 1-click "Open Controlled Browser for Owner Login" inline banner in chat when a bot hits login/CAPTCHA (R2-2).
import { useState } from 'react'
import { ExternalLink, Loader2, ShieldAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { ownBotHost } from '@/lib/bot-hosts'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { toast } from 'sonner'
import {
  isPelagoControlledBrowserToolName,
  normalizeControlledBrowserProfileId,
  type PelagoControlledBrowserOpenLoginResult
} from '../../../../shared/ztc-bots/pelago-controlled-browser-contract'
import type {
  NativeChatBlock,
  NativeChatMessage
} from '../../../../shared/native-chat/native-chat-types'
import { pairNativeChatToolResults } from '../../../../shared/native-chat/tools/native-chat-tool-pairing'

const LOGIN_OR_CAPTCHA_RE =
  /\[HUMAN_VERIFICATION_REQUIRED\]|\[OWNER_LOGIN_SUGGESTED\]|Open Controlled Browser for Owner Login|Refusing (?:browser_type on password|to interact with CAPTCHA|browser_screenshot while a CAPTCHA)/i
const OUTPUT_URL_RE = /^URL:\s*(https?:\/\/\S+)/m
const OUTPUT_PROFILE_ID_RE = /^Browser Profile:\s*([a-zA-Z0-9_-]{1,64})\s*$/m

export type BrowserOwnerTakeoverInfo = {
  url: string | null
  host: string | null
  profileId: string | null
  isCaptcha: boolean
}

function extractHostControlledBrowserHeader(output: string): string {
  if (output.startsWith('Interactive Elements (') || output.startsWith('Visible Content:')) {
    return ''
  }
  let cut = output.length
  for (const marker of ['\nInteractive Elements (', '\nVisible Content:']) {
    const idx = output.indexOf(marker)
    if (idx !== -1 && idx < cut) {
      cut = idx
    }
  }
  return output.slice(0, cut)
}

/** Extracts contextual Owner Login takeover prompt when a controlled browser tool reports login wall or CAPTCHA. */
export function parseControlledBrowserTakeover(
  toolName: string,
  toolInput: unknown,
  output: string | undefined
): BrowserOwnerTakeoverInfo | null {
  if (!isPelagoControlledBrowserToolName(toolName) || !output) {
    return null
  }
  const hostHeader = extractHostControlledBrowserHeader(output)
  if (!LOGIN_OR_CAPTCHA_RE.test(hostHeader)) {
    return null
  }
  let rawUrl: string | null = OUTPUT_URL_RE.exec(hostHeader)?.[1]?.trim() ?? null
  if (!rawUrl && toolInput && typeof toolInput === 'object' && 'url' in toolInput) {
    const candidate = (toolInput as { url?: unknown }).url
    if (typeof candidate === 'string' && /^https?:\/\//i.test(candidate.trim())) {
      rawUrl = candidate.trim()
    }
  }
  let host: string | null = null
  if (rawUrl) {
    try {
      const parsed = new URL(rawUrl)
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        host = parsed.hostname
      } else {
        rawUrl = null
      }
    } catch {
      rawUrl = null
    }
  }
  const rawProfileId = OUTPUT_PROFILE_ID_RE.exec(hostHeader)?.[1]?.trim() ?? null
  const profileId = normalizeControlledBrowserProfileId(rawProfileId)
  return {
    url: rawUrl,
    host,
    profileId,
    isCaptcha: /\[HUMAN_VERIFICATION_REQUIRED\]|Refusing (?:to interact with CAPTCHA|browser_screenshot while a CAPTCHA)/i.test(hostHeader)
  }
}

/** Extracts the latest unresolved browser login/CAPTCHA takeover banner per conversation turn. */
export function extractTurnBrowserTakeovers(
  messages: readonly NativeChatMessage[],
  turnKeys: readonly (string | undefined)[]
): Map<string, BrowserOwnerTakeoverInfo> {
  const blocksByTurn = new Map<string, NativeChatBlock[]>()
  for (let i = 0; i < messages.length; i += 1) {
    const tk = turnKeys[i]
    if (!tk) {
      continue
    }
    let list = blocksByTurn.get(tk)
    if (!list) {
      list = []
      blocksByTurn.set(tk, list)
    }
    list.push(...messages[i]!.blocks)
  }
  const out = new Map<string, BrowserOwnerTakeoverInfo>()
  for (const [tk, blocks] of blocksByTurn) {
    const { resultByCall } = pairNativeChatToolResults(blocks)
    let active: BrowserOwnerTakeoverInfo | null = null
    for (const block of blocks) {
      if (block.type !== 'tool-call' || block.state === 'running' || !isPelagoControlledBrowserToolName(block.name)) {
        continue
      }
      const res = resultByCall.get(block)
      const takeover = parseControlledBrowserTakeover(block.name, block.input, res?.output)
      if (takeover) {
        active = takeover
      } else if (res && !res.isError) {
        active = null
      }
    }
    if (active) {
      out.set(tk, active)
    }
  }
  return out
}

export function PelagoBrowserOwnerLoginBanner({
  info,
  isLocalHost
}: {
  info: BrowserOwnerTakeoverInfo
  isLocalHost: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const [opening, setOpening] = useState(false)

  const handleOpen = async (): Promise<void> => {
    if (opening || !isLocalHost) {
      return
    }
    setOpening(true)
    try {
      const payload: { url?: string; profileId?: string } = {}
      if (info.url) {
        payload.url = info.url
      }
      if (info.profileId) {
        payload.profileId = info.profileId
      }
      const res = await callRuntimeRpc<PelagoControlledBrowserOpenLoginResult>(
        ownBotHost().target,
        'pelago.browser.openLoginWindow',
        payload
      )
      if (!res.ok) {
        toast.error(
          res.error ||
            t('pelago.controlledBrowser.openFailed', 'Could not open the controlled browser login window.')
        )
      }
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : t('pelago.controlledBrowser.openFailed', 'Could not open the controlled browser login window.')
      )
    } finally {
      setOpening(false)
    }
  }

  return (
    <div
      data-pelago-browser-takeover-banner=""
      className="my-1 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-status-warning/40 bg-status-warning/10 px-3 py-2 text-2xs"
    >
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <ShieldAlert className="size-3.5 shrink-0 text-status-warning-text" aria-hidden />
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="font-medium text-foreground">
            {info.isCaptcha
              ? t(
                  'pelago.controlledBrowser.chatTakeoverCaptcha',
                  'Human verification detected — manual sign-in required in isolated browser'
                )
              : t(
                  'pelago.controlledBrowser.chatTakeoverLogin',
                  'Sign-in required — complete login manually in isolated browser'
                )}
          </div>
          {info.host || info.profileId ? (
            <div className="flex flex-wrap items-center gap-1.5 font-mono text-3xs text-muted-foreground">
              {info.host ? <span className="truncate">{info.host}</span> : null}
              {info.profileId ? (
                <span
                  data-pelago-browser-takeover-profile={info.profileId}
                  className="rounded bg-background/60 px-1 py-0.5"
                >
                  {info.profileId}
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
      {isLocalHost ? (
        <Button
          type="button"
          size="xs"
          variant="default"
          data-pelago-chat-open-controlled-browser=""
          disabled={opening}
          onClick={() => void handleOpen()}
        >
          {opening ? (
            <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
          ) : (
            <ExternalLink className="size-3" aria-hidden />
          )}
          <span>
            {t('pelago.controlledBrowser.openLoginButton', 'Open Controlled Browser for Owner Login')}
          </span>
        </Button>
      ) : (
        <span className="text-3xs text-muted-foreground">
          {t(
            'pelago.controlledBrowser.remoteHostDisabled',
            'Owner login and isolated browser session controls are only available on the local desktop host.'
          )}
        </span>
      )}
    </div>
  )
}
