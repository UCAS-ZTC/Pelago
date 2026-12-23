// Live verified artifacts list and PelagoEvidenceDrawer trigger for the War Room context drawer Artifacts tab.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, ExternalLink, FileCheck2, FileText, Globe, Loader2, RefreshCw } from 'lucide-react'
import { PelagoEvidenceDrawer } from '@/components/pelago-evidence/PelagoEvidenceDrawer'
import { PelagoVerificationBadge } from '@/components/pelago-evidence/PelagoVerificationBadge'
import { PelagoVisionOcrBadge } from '@/components/pelago-evidence/PelagoVisionOcrBadge'
import {
  listPelagoVerifiedArtifacts,
  type PelagoArtifactsRuntimeTarget
} from '@/components/pelago-evidence/pelago-artifacts-client'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useMountedRef } from '@/hooks/useMountedRef'
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import { useIntlLocale, useTranslate, type Translate } from '@/i18n/use-translate'
import { botHostTarget } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../shared/bot-types'
import type { BotGroup } from '../../../shared/bots/bot-group'
import type {
  PelagoArtifactProducerKind,
  PelagoVerifiedArtifactSummary
} from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import type { PelagoDrawerJumpFn } from './PelagoEmployeeOverviewTab'

const TIMESTAMP_FORMAT: Intl.DateTimeFormatOptions = {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit'
}

const MAX_CHANNEL_ARTIFACTS = 10
const MAX_FALLBACK_ARTIFACTS = 8

function producerKindLabel(kind: PelagoArtifactProducerKind, t: Translate): string {
  switch (kind) {
    case 'pelago_direct':
      return t('pelago.artifacts.producerDirect', 'Direct')
    case 'bot_cli':
      return t('pelago.artifacts.producerBot', 'Employee')
    case 'pipeline_step':
      return t('pelago.artifacts.producerPipeline', 'Pipeline')
    case 'a2a_remote':
      return t('pelago.artifacts.producerRemote', 'Remote A2A')
    case 'user_manual':
      return t('pelago.artifacts.producerManual', 'Manual')
  }
}

function safeHostTarget(hostId: BotGroup['hostId']): PelagoArtifactsRuntimeTarget | null {
  try {
    return botHostTarget(hostId)
  } catch {
    return null
  }
}

export function PelagoDepartmentArtifactsSection({
  group,
  roomGroup,
  sameHostBots,
  worktreeId,
  offline,
  onJump
}: {
  group: BotGroup
  roomGroup?: BotGroup
  sameHostBots?: readonly Bot[]
  worktreeId: string | null
  offline: boolean
  onJump: PelagoDrawerJumpFn
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const mountedRef = useMountedRef()
  const seqRef = useRef(0)
  const hostTarget = useMemo(() => safeHostTarget(group.hostId), [group.hostId])
  const botNameById = useMemo(
    () => new Map((sameHostBots ?? []).map((bot) => [bot.id, bot.name])),
    [sameHostBots]
  )
  const memberBotIds = useMemo(
    () => new Set((roomGroup ?? group).members.map((member) => member.botId)),
    [group, roomGroup]
  )

  const [artifacts, setArtifacts] = useState<PelagoVerifiedArtifactSummary[]>([])
  const [loading, setLoading] = useState(() => !offline && hostTarget !== null)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<PelagoVerifiedArtifactSummary | null>(null)

  const loadArtifacts = useCallback(async () => {
    const seq = ++seqRef.current
    if (offline || !hostTarget) {
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    try {
      const res = await listPelagoVerifiedArtifacts({ limit: 50 }, hostTarget)
      if (!mountedRef.current || seqRef.current !== seq) {
        return
      }
      setArtifacts(res.artifacts ?? [])
    } catch (err) {
      if (!mountedRef.current || seqRef.current !== seq) {
        return
      }
      setError(
        err instanceof Error
          ? err.message
          : t('pelago.artifacts.loadFailed', 'Could not load local verified artifacts.')
      )
    } finally {
      if (mountedRef.current && seqRef.current === seq) {
        setLoading(false)
      }
    }
  }, [hostTarget, mountedRef, offline, t])

  useEffect(() => {
    setArtifacts([])
    setSelected(null)
    void loadArtifacts()
  }, [group.hostId, group.id, loadArtifacts])

  useEffect(() => {
    return onBotsChanged(() => void loadArtifacts(), group.hostId, { kinds: ['artifacts'] })
  }, [group.hostId, loadArtifacts])

  const { displayed, isWorkspaceFallback, totalMatched } = useMemo(() => {
    const folderKey = group.folderWorkspaceId ? `folder:${group.folderWorkspaceId}` : null
    const channelMatched = artifacts.filter((item) => {
      if (item.producerBotId && memberBotIds.has(item.producerBotId)) {
        return true
      }
      if (worktreeId && item.worktreeId === worktreeId) {
        return true
      }
      if (
        group.folderWorkspaceId &&
        (item.worktreeId === group.folderWorkspaceId || item.worktreeId === folderKey)
      ) {
        return true
      }
      return false
    })
    if (channelMatched.length > 0) {
      return {
        displayed: channelMatched.slice(0, MAX_CHANNEL_ARTIFACTS),
        isWorkspaceFallback: false,
        totalMatched: channelMatched.length
      }
    }
    return {
      displayed: artifacts.slice(0, MAX_FALLBACK_ARTIFACTS),
      isWorkspaceFallback: artifacts.length > 0,
      totalMatched: artifacts.length
    }
  }, [artifacts, group.folderWorkspaceId, memberBotIds, worktreeId])

  const formatter = useMemo(() => uiDateTimeFormat(TIMESTAMP_FORMAT, intlLocale), [intlLocale])

  return (
    <section
      data-pelago-warroom-artifacts=""
      aria-label={t('pelago.warroom.artifactsSectionTitle', 'Verified Artifacts')}
      className="space-y-2"
    >
      <div className="flex items-center justify-between gap-2 text-3xs font-semibold uppercase tracking-wider text-muted-foreground">
        <span className="inline-flex min-w-0 items-center gap-1.5">
          <FileCheck2 className="size-3 shrink-0" aria-hidden />
          <span className="truncate">
            {t('pelago.warroom.artifactsSectionTitle', 'Verified Artifacts')}
          </span>
        </span>
        <div className="flex shrink-0 items-center gap-1">
          {!loading ? <span className="tabular-nums">{totalMatched}</span> : null}
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            disabled={loading || offline || !hostTarget}
            aria-label={t('auto.components.artifacts.ArtifactsPage.refresh', 'Refresh')}
            onClick={() => void loadArtifacts()}
          >
            <RefreshCw
              className={cn('size-3', loading && 'animate-spin motion-reduce:animate-none')}
              aria-hidden
            />
          </Button>
        </div>
      </div>

      <div className="space-y-2 rounded-xl border border-border/80 bg-background/60 p-2.5">
        {isWorkspaceFallback ? (
          <p className="rounded-md bg-muted/45 px-2 py-1 text-3xs leading-snug text-muted-foreground">
            {t(
              'pelago.warroom.artifactsFallbackHint',
              'No channel-specific artifacts yet — showing recent workspace deliverables.'
            )}
          </p>
        ) : null}

        {loading && displayed.length === 0 ? (
          <div className="flex items-center gap-1.5 px-1 py-2 text-2xs text-muted-foreground">
            <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
            <span>{t('pelago.warroom.artifactsLoading', 'Loading verified artifacts…')}</span>
          </div>
        ) : error ? (
          <div className="flex items-start gap-1.5 rounded-lg border border-destructive/30 bg-destructive/10 p-2 text-3xs text-destructive">
            <AlertCircle className="mt-0.5 size-3 shrink-0" aria-hidden />
            <span className="min-w-0 flex-1 break-words">{error}</span>
          </div>
        ) : displayed.length === 0 ? (
          <div className="space-y-2 px-1 py-1.5">
            <p className="text-2xs leading-relaxed text-muted-foreground">
              {t(
                'pelago.warroom.artifactsEmpty',
                'No verified artifacts yet. Deliverables verified or extracted by channel members will appear here.'
              )}
            </p>
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => onJump((s) => s.openArtifactsPage())}
            >
              <ExternalLink className="size-3" aria-hidden />
              <span>{t('pelago.warroom.openAllArtifacts', 'Open Artifacts')}</span>
            </Button>
          </div>
        ) : (
          <>
            <ul className="space-y-1.5">
              {displayed.map((item) => {
                const producerLabel = item.producerBotId
                  ? (botNameById.get(item.producerBotId) ?? producerKindLabel(item.producerKind, t))
                  : producerKindLabel(item.producerKind, t)
                const primarySource = item.sourceLabels[0] ?? null
                const updatedLabel = formatter.format(new Date(item.updatedAt))
                const isWebArtifact =
                  item.metadata?.provider === 'pelago_web_fetch' ||
                  item.metadata?.provider === 'pelago_web_verified'
                const isWebSnapshotOnly =
                  item.metadata?.provider === 'pelago_web_fetch' &&
                  item.verification.totalClaims === 0
                const coverage = `${Math.round(item.verification.groundingRate * 100)}%`
                return (
                  <li key={item.artifactId}>
                    <button
                      type="button"
                      data-pelago-drawer-artifact={item.artifactId}
                      onClick={() => setSelected(item)}
                      className="flex w-full min-w-0 flex-col gap-1 rounded-lg border border-border/70 bg-card/80 p-2 text-left transition-colors hover:border-primary/40 hover:bg-accent/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <div className="flex min-w-0 flex-wrap items-start justify-between gap-1.5">
                        <span className="line-clamp-2 min-w-0 flex-1 break-words text-xs font-medium text-foreground">
                          {item.title}
                        </span>
                        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1">
                          {isWebSnapshotOnly ? (
                            <Badge variant="secondary">
                              {t('pelago.evidence.webSnapshotUnverified', 'Web snapshot · Unverified')}
                            </Badge>
                          ) : (
                            <>
                              {isWebArtifact &&
                              item.verification.totalClaims > 0 &&
                              item.verification.verdict === 'verified' ? (
                                <Badge variant="outline">
                                  {t('pelago.evidence.webVerifiedBadge', 'Verified web evidence')}
                                </Badge>
                              ) : null}
                              <PelagoVerificationBadge
                                verdict={item.verification.verdict}
                                groundedCount={item.verification.groundedCount}
                                totalClaims={item.verification.totalClaims}
                              />
                              <span className="font-mono text-3xs tabular-nums text-muted-foreground">
                                {coverage}
                              </span>
                            </>
                          )}
                          <PelagoVisionOcrBadge
                            method={
                              typeof item.metadata?.extractionMethod === 'string'
                                ? item.metadata.extractionMethod
                                : undefined
                            }
                          />
                        </div>
                      </div>
                      <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-3xs text-muted-foreground">
                        <span className="truncate">{producerLabel}</span>
                        {!isWebSnapshotOnly ? (
                          <>
                            <span aria-hidden>·</span>
                            <span className="tabular-nums">
                              {t('pelago.artifacts.spanCount', '{{count}} spans', {
                                count: item.spanCount
                              })}
                            </span>
                          </>
                        ) : null}
                        <span aria-hidden>·</span>
                        <span className="tabular-nums">{updatedLabel}</span>
                      </div>
                      {primarySource ? (
                        <div className="flex min-w-0 items-center gap-1 pt-0.5">
                          <Badge variant="outline" className="max-w-full">
                            {isWebArtifact ? (
                              <Globe className="mr-1 size-2.5 shrink-0" aria-hidden />
                            ) : (
                              <FileText className="mr-1 size-2.5 shrink-0" aria-hidden />
                            )}
                            <span className="truncate">{primarySource}</span>
                          </Badge>
                        </div>
                      ) : null}
                    </button>
                  </li>
                )
              })}
            </ul>
            {totalMatched > displayed.length ? (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                className="w-full justify-center"
                onClick={() => onJump((s) => s.openArtifactsPage())}
              >
                <ExternalLink className="size-3" aria-hidden />
                <span>
                  {t('pelago.warroom.viewAllArtifactsCount', 'View all {{count}} artifacts', {
                    count: totalMatched
                  })}
                </span>
              </Button>
            ) : null}
          </>
        )}
      </div>

      {hostTarget ? (
        <PelagoEvidenceDrawer
          evidence={
            selected
              ? { artifactId: selected.artifactId, verdict: selected.verification.verdict }
              : null
          }
          title={selected?.title}
          hostId={group.hostId}
          target={hostTarget}
          onClose={() => setSelected(null)}
        />
      ) : null}
    </section>
  )
}
