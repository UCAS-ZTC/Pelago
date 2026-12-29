import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../shared/bot-types'
import { useBotAvatarLook } from './bot-avatar-image'
import type { BotOnHost } from '@/lib/bot-hosts'
import { botFallback } from '../../../../shared/bots/bot-avatar-fallback'
import { parseBotAvatar } from '../../../../shared/bot-avatar'
import { BOT_MASCOT_URLS } from './bot-mascots'
import type { BotOutfitArt, BotPictureSize } from './bot-mascot-look'
import type { BotOutfitSprite } from './bot-outfit-art'
import { useBotPictureGenerating } from './avatar-generation-requests'
import {
  hashPelagoMonogramSlot,
  usePelagoAvatarStyle
} from '@/pelago-shell/pelago-atelier-preferences'
import { usePelagoCompanyDeskMounted } from '@/pelago-shell/pelago-topbar-context'

/** The bot's picture, else its emoji, else its initial; veiled with a spinner while a new one is being
 *  made for it, from a picker open or closed. */
export function BotAvatar({
  bot,
  size,
  preserveMascot = false,
  className,
  style
}: {
  bot: Pick<Bot, 'id' | 'name' | 'avatar' | 'avatarColor' | 'avatarOutfit'> & BotOnHost
  /** 'large' for a picture over about 48 px, so an outfit draws its large art. */
  size?: BotPictureSize
  /** Keep the underlying mascot preview visible (e.g. inside the editable picture picker button). */
  preserveMascot?: boolean
  className?: string
  style?: React.CSSProperties
}): React.JSX.Element {
  const look = useBotAvatarLook(bot, size)
  const inCompanyDesk = usePelagoCompanyDeskMounted()
  const avatarStyle = usePelagoAvatarStyle()
  const parsed = parseBotAvatar(bot.avatar)
  const useMonogram =
    !preserveMascot &&
    inCompanyDesk &&
    // An employee hired without a picture keeps the coloured letter.
    (avatarStyle === 'monogram' || parsed === null) &&
    parsed?.kind !== 'upload' &&
    parsed?.kind !== 'emoji'
  return (
    <BotAvatarTile
      src={useMonogram ? null : look.src}
      outfit={useMonogram ? null : look.outfit}
      monogramSlot={useMonogram ? hashPelagoMonogramSlot(bot.id || bot.name) : undefined}
      fallback={botFallback(bot)}
      className={className}
      style={style}
      generating={useBotPictureGenerating(bot)}
    />
  )
}

/** A bot on another computer, by the avatar its mail carried: its mascot or emoji, else its initial
 *  (an upload stays on that computer). */
export function CarriedBotAvatar({
  name,
  avatar,
  className
}: {
  name: string
  avatar: string | null
  className?: string
}): React.JSX.Element {
  const parsed = parseBotAvatar(avatar)
  const inCompanyDesk = usePelagoCompanyDeskMounted()
  const avatarStyle = usePelagoAvatarStyle()
  const useMonogram =
    inCompanyDesk &&
    (avatarStyle === 'monogram' || parsed === null) &&
    parsed?.kind !== 'upload' &&
    parsed?.kind !== 'emoji'
  return (
    <BotAvatarTile
      src={!useMonogram && parsed?.kind === 'mascot' ? BOT_MASCOT_URLS[parsed.id] : null}
      monogramSlot={useMonogram ? hashPelagoMonogramSlot(name) : undefined}
      fallback={botFallback({ name, avatar })}
      className={className}
    />
  )
}

/** The tile itself, for a picture not yet saved to a bot (the New bot dialog); `outfit` draws over it. */
export function BotAvatarTile({
  src,
  fallback,
  outfit,
  monogramSlot,
  className,
  style,
  generating = false
}: {
  src: string | null
  fallback: React.ReactNode
  outfit?: BotOutfitArt | null
  monogramSlot?: number
  className?: string
  style?: React.CSSProperties
  /** A new picture is being made: a light veil with a spinner, the current face still showing. */
  generating?: boolean
}): React.JSX.Element {
  return (
    <span
      aria-hidden
      data-pelago-monogram={src === null && monogramSlot !== undefined ? monogramSlot : undefined}
      style={style}
      className={cn(
        'relative flex size-6 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-muted text-xs font-semibold text-foreground',
        src && 'border-0 bg-transparent',
        src === null && monogramSlot !== undefined && 'border-0',
        className
      )}
    >
      {src ? (
        <img src={src} alt="" draggable={false} className="size-full object-cover" />
      ) : (
        fallback
      )}
      {src && outfit ? <OutfitArt art={outfit} /> : null}
      {generating ? <BotPictureGeneratingVeil /> : null}
    </span>
  )
}

/** Over a picture being replaced by one still being made. */
export function BotPictureGeneratingVeil(): React.JSX.Element {
  return (
    <span className="absolute inset-0 flex items-center justify-center rounded-[inherit] bg-black/40 text-white">
      <LoadingSpinner className="size-1/2 max-h-4 max-w-4" />
    </span>
  )
}

/** Draws one sprite slice from an outfit WebP sheet filling its clipped parent box. */
export function OutfitSprite({ sprite }: { sprite: BotOutfitSprite }): React.JSX.Element {
  const [sheetW, sheetH] = sprite.sheetSize
  const [sx, sy, sw, sh] = sprite.rect
  return (
    <img
      src={sprite.sheet}
      alt=""
      // Off the paint path: the mascot draws at once and its outfit joins when decoded.
      decoding="async"
      draggable={false}
      style={{
        width: `${(sheetW / sw) * 100}%`,
        height: `${(sheetH / sh) * 100}%`,
        transform: `translate(${-(sx / sheetW) * 100}%, ${-(sy / sheetH) * 100}%)`
      }}
      className="pointer-events-none block max-w-none"
    />
  )
}

// The art's place on the 128 px tile, as a share of the tile, so it fits any tile size.
export function OutfitArt({ art }: { art: BotOutfitArt }): React.JSX.Element {
  const [x, y, width, height] = art.at.map((v) => `${(v / 128) * 100}%`)
  return (
    <span
      style={{ left: x, top: y, width, height }}
      className="pointer-events-none absolute overflow-hidden"
    >
      <OutfitSprite sprite={art.sprite} />
    </span>
  )
}
