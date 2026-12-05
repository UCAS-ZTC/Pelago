// Natural-language Ask Chief command bar & global quick jump entry at the top of Pelago Home.
import { useEffect, useRef, useState } from 'react'
import { Crown, Search, Send, Sparkles } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { openBotHomeTab } from '@/lib/bot-catalog'
import { runWithFinally } from '@/lib/run-with-finally'
import { useAppStore } from '@/store/index'
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'
import type { Bot } from '../../../../shared/bot-types'
import { dispatchPelagoDelegation, type PelagoOrgRpcTarget } from '../pelago-org/pelago-org-client'

type AskMode = 'chat' | 'dispatch'

export function PelagoAskChiefBar({
  chiefBot,
  target,
  onNavigateSection,
  onDispatched
}: {
  chiefBot: Bot | null
  target: PelagoOrgRpcTarget
  onNavigateSection: (section: ZtcDashboardSection) => void
  onDispatched: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const openModal = useAppStore((s) => s.openModal)
  const [prompt, setPrompt] = useState('')
  const [mode, setMode] = useState<AskMode>('chat')
  const [submitting, setSubmitting] = useState(false)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const quickPrompts = [
    t(
      'ztc.home.askChief.chipSummary',
      'Summarize today’s progress across all bots and highlight any blockers.'
    ),
    t(
      'ztc.home.askChief.chipEventRule',
      'Create an event rule that notifies you whenever any subordinate task fails.'
    ),
    t(
      'ztc.home.askChief.chipSharedSoul',
      'Review our team shared instructions and suggest improvements for consistency.'
    )
  ]

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    const trimmed = prompt.trim()
    if (!trimmed || !chiefBot || submitting) {
      return
    }
    setSubmitting(true)
    await runWithFinally(
      async () => {
        try {
          if (mode === 'dispatch') {
            const firstLine = trimmed.split(/\r?\n/, 1)[0] ?? ''
            const title = Array.from(firstLine).slice(0, 72).join('')
            await dispatchPelagoDelegation(
              {
                toBot: chiefBot.id,
                title: title || t('ztc.home.askChief.defaultTaskTitle', 'Owner directive'),
                body: trimmed
              },
              target
            )
            if (mountedRef.current) {
              setPrompt('')
              await onDispatched()
            }
            toast.success(
              t(
                'ztc.home.askChief.dispatchSuccess',
                'Dispatched to {{name}} with zero-token event supervision.',
                { name: chiefBot.name }
              )
            )
          } else {
            const opened = await openBotHomeTab(chiefBot, { draft: trimmed })
            if (opened) {
              if (mountedRef.current) {
                setPrompt('')
              }
            } else {
              toast.error(
                t('ztc.home.askChief.openChatFailed', 'Could not open {{name}}’s chat right now.', {
                  name: chiefBot.name
                })
              )
            }
          }
        } catch (err) {
          toast.error(
            err instanceof Error
              ? err.message
              : t('ztc.home.askChief.submitFailed', 'Failed to send directive to Chief of Staff.')
          )
        }
      },
      () => {
        if (mountedRef.current) {
          setSubmitting(false)
        }
      }
    )
  }

  if (!chiefBot) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3 shadow-xs">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
            <Crown className="size-4" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-medium text-foreground">
              {t('ztc.home.askChief.noChiefTitle', 'No Chief of Staff assigned yet')}
            </div>
            <div className="text-xs text-muted-foreground">
              {t(
                'ztc.home.askChief.noChiefDesc',
                'Assign a Chief of Staff to orchestrate bots, update shared configs, and supervise tasks in natural language.'
              )}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="sm" onClick={() => onNavigateSection('org')}>
            <Crown className="size-3.5" />
            <span>{t('ztc.home.askChief.assignChiefBtn', 'Assign Chief')}</span>
          </Button>
          <Button size="sm" variant="outline" onClick={() => openModal('bot-templates')}>
            <Sparkles className="size-3.5" />
            <span>{t('ztc.home.askChief.browseTemplates', 'Bot Templates')}</span>
          </Button>
          <Button size="sm" variant="ghost" onClick={() => openModal('worktree-palette')}>
            <Search className="size-3.5" />
            <span>{t('ztc.home.askChief.quickJump', 'Quick Jump')}</span>
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-2.5 rounded-xl border border-border bg-card px-4 py-3 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-medium text-foreground">
          <Crown className="size-3.5 text-ztc-chart-3" />
          <span>
            {t('ztc.home.askChief.heading', 'Direct Chief of Staff · {{name}}', {
              name: chiefBot.name
            })}
          </span>
        </div>
        <div className="flex items-center gap-1">
          <Button
            size="xs"
            variant={mode === 'chat' ? 'secondary' : 'ghost'}
            onClick={() => setMode('chat')}
          >
            {t('ztc.home.askChief.modeChat', 'Chat')}
          </Button>
          <Button
            size="xs"
            variant={mode === 'dispatch' ? 'secondary' : 'ghost'}
            onClick={() => setMode('dispatch')}
          >
            {t('ztc.home.askChief.modeDispatch', 'Supervised Dispatch')}
          </Button>
          <Button size="xs" variant="ghost" onClick={() => openModal('worktree-palette')}>
            <Search className="size-3" />
            <span>{t('ztc.home.askChief.quickJump', 'Quick Jump')}</span>
          </Button>
        </div>
      </div>

      <form onSubmit={(e) => void handleSubmit(e)} className="flex items-center gap-2">
        <Input
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          disabled={submitting}
          placeholder={
            mode === 'dispatch'
              ? t(
                  'ztc.home.askChief.dispatchPlaceholder',
                  'Dispatch a supervised objective to {{name}} (auto-harvest & fail-fast)…',
                  { name: chiefBot.name }
                )
              : t(
                  'ztc.home.askChief.chatPlaceholder',
                  'Ask {{name}} to coordinate bots, update rules, or configure team defaults…',
                  { name: chiefBot.name }
                )
          }
          aria-label={t('ztc.home.askChief.inputAria', 'Directive for Chief of Staff')}
          className="flex-1"
        />
        <Button type="submit" size="sm" disabled={submitting || prompt.trim().length === 0}>
          <Send className="size-3.5" />
          <span>
            {mode === 'dispatch'
              ? t('ztc.home.askChief.sendDispatch', 'Dispatch')
              : t('ztc.home.askChief.sendChat', 'Ask Chief')}
          </span>
        </Button>
      </form>

      <div className="flex flex-wrap items-center gap-1.5">
        {quickPrompts.map((chip) => (
          <Button
            key={chip}
            size="xs"
            variant="outline"
            disabled={submitting}
            onClick={() => setPrompt(chip)}
          >
            <span className="max-w-[260px] truncate">{chip}</span>
          </Button>
        ))}
      </div>
    </div>
  )
}
