// Reusable Cloud TTS Read-Aloud button for Desktop Briefings and Assistant Chat replies.
import { useEffect, useRef, useState } from 'react'
import { Square, Volume2 } from 'lucide-react'
import { toast } from 'sonner'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { formatPelagoUiError } from '@/lib/pelago-user-error'
import { CLOUD_TTS_MAX_TEXT_CHARS } from '../../../../shared/speech/tts-types'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { synthesizeCloudTts } from './pelago-tts-client'

function base64ToBlobUrl(base64: string, mimeType: string): string {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }
  return URL.createObjectURL(new Blob([bytes], { type: mimeType }))
}

export function PelagoReadAloudButton({
  text,
  target,
  className,
  disabled = false
}: {
  text: string
  target?: RuntimeClientTarget
  className?: string
  disabled?: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const [phase, setPhase] = useState<'idle' | 'loading' | 'playing'>('idle')
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const blobUrlRef = useRef<string | null>(null)
  const mountedRef = useRef(true)

  const stopPlayback = () => {
    if (audioRef.current) {
      audioRef.current.pause()
      audioRef.current.src = ''
      audioRef.current = null
    }
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current)
      blobUrlRef.current = null
    }
    if (mountedRef.current) {
      setPhase('idle')
    }
  }

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      stopPlayback()
    }
  }, [])

  const trimmed = text.trim()
  if (!trimmed) {
    return null
  }

  const handleClick = async () => {
    if (phase === 'playing') {
      stopPlayback()
      return
    }
    if (phase === 'loading' || disabled) {
      return
    }
    setPhase('loading')
    try {
      const clipped = trimmed.slice(0, CLOUD_TTS_MAX_TEXT_CHARS)
      const res = await synthesizeCloudTts({ text: clipped }, target)
      if (!mountedRef.current) {
        return
      }
      const url = base64ToBlobUrl(res.audioBase64, res.mimeType)
      blobUrlRef.current = url
      const audio = new Audio(url)
      audioRef.current = audio
      audio.addEventListener('ended', stopPlayback, { once: true })
      audio.addEventListener('error', stopPlayback, { once: true })
      await audio.play()
      if (mountedRef.current) {
        setPhase('playing')
      }
    } catch (err: unknown) {
      stopPlayback()
      toast.error(formatPelagoUiError(err, t))
    }
  }

  const label =
    phase === 'playing'
      ? t('pelago.tts.stopReadAloud', 'Stop reading aloud')
      : phase === 'loading'
        ? t('pelago.tts.synthesizing', 'Synthesizing speech…')
        : t('pelago.tts.readAloud', 'Read aloud')

  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip>
        <TooltipTrigger asChild aria-describedby={undefined}>
          <button
            type="button"
            data-pelago-read-aloud=""
            disabled={disabled || phase === 'loading'}
            onClick={() => void handleClick()}
            aria-label={label}
            className={cn(
              'flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40',
              phase === 'playing' && 'text-primary',
              className
            )}
          >
            {phase === 'loading' ? (
              <LoadingSpinner className="size-3.5" />
            ) : phase === 'playing' ? (
              <Square className="size-3 fill-current" aria-hidden />
            ) : (
              <Volume2 className="size-3.5" aria-hidden />
            )}
          </button>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={4}>
          {label}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}
