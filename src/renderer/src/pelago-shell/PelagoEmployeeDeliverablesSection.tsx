// Live Deliverables & Verified Evidence section for the Employee Desk context drawer Files tab.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, FileCheck2, Globe, Loader2, RefreshCw } from 'lucide-react'
import { PelagoEvidenceDrawer } from '@/components/pelago-evidence/PelagoEvidenceDrawer'
import { PelagoVerificationBadge } from '@/components/pelago-evidence/PelagoVerificationBadge'
import { PelagoVisionOcrBadge } from '@/components/pelago-evidence/PelagoVisionOcrBadge'
import { listPelagoVerifiedArtifacts } from '@/components/pelago-evidence/pelago-artifacts-client'
import {
  PelagoDelegationDeliverablesStrip,
  parseDelegationUiDeliverables
} from '@/components/pelago-org/PelagoDelegationDeliverablesStrip'
import {
  usePelagoOrgState,
  type PelagoOrgRpcTarget
} from '@/components/pelago-org/pelago-org-client'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useTranslate } from '@/i18n/use-translate'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import type { Bot } from '../../../shared/bot-types'
import type {
  PelagoVerifiedArtifactSummary,
  ZtcEvidenceRef
} from '../../../shared/ztc-bots/pelago-verified-artifact-contract'

const MAX_DELEGATION_ENTRIES = 6
const MAX_ARTIFACT_ENTRIES = 8

export function PelagoEmployeeDeliverablesSection({
  bot,
  target,
  offline
}: {
  bot: Bot
  target: PelagoOrgRpcTarget
  offline: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const mountedRef = useMountedRef()
  const seqRef = useRef(0)
  const envId = target.kind === 'environment' ? target.environmentId : null
  const effectiveTarget = useMemo<PelagoOrgRpcTarget>(
    () => (envId === null ? { kind: 'local' } : { kind: 'environment', environmentId: envId }),
    [envId]
  )
  const {
    state: orgState,
    loading: orgLoading,
    error: orgError,
    refresh: refreshOrg
  } = usePelagoOrgState({
    hostId: bot.hostId,
    target: effectiveTarget,
    enabled: !offline
  })
  const [artifacts, setArtifacts] = useState<PelagoVerifiedArtifactSummary[]>([])
  const [artifactsLoading, setArtifactsLoading] = useState(() => !offline)
  const [artifactsError, setArtifactsError] = useState<string | null>(null)
  const [selectedEvidence, setSelectedEvidence] = useState<{
    evidence: ZtcEvidenceRef
    title: string
  } | null>(null)

  const loadArtifacts = useCallback(async () => {
    const seq = ++seqRef.current
    if (offline) {
      setArtifactsLoading(false)
      return
    }
    setArtifactsLoading(true)
    setArtifactsError(null)
    try {
      const res = await listPelagoVerifiedArtifacts(
        { botId: bot.id, limit: MAX_ARTIFACT_ENTRIES * 2 },
        effectiveTarget
      )
      if (!mountedRef.current || seqRef.current !== seq) {
        return
      }
      setArtifacts(res.artifacts ?? [])
    } catch (err) {
      if (!mountedRef.current || seqRef.current !== seq) {
        return
      }
      setArtifacts([])
      setArtifactsError(
        err instanceof Error
          ? err.message
          : t('pelago.desk.deliverablesLoadError', 'Could not load verified evidence right now.')
      )
    } finally {
      if (mountedRef.current && seqRef.current === seq) {
        setArtifactsLoading(false)
      }
    }
  }, [bot.id, effectiveTarget, mountedRef, offline, t])

  useEffect(() => {
    void loadArtifacts()
  }, [loadArtifacts])

  useEffect(() => {
    if (offline) {
      return
    }
    return onBotsChanged(() => void loadArtifacts(), bot.hostId, { kinds: ['artifacts'] })
  }, [bot.hostId, loadArtifacts, offline])

  const linkedDelegations = useMemo(() => {
    if (offline) {
      return []
    }
    const list = orgState?.delegations ?? []
    return list
      .filter((item) => {
        if (item.assigneeBotId !== bot.id && item.issuerBotId !== bot.id) {
          return false
        }
        const parsed = parseDelegationUiDeliverables(item.resultJson)
        return (
          parsed.artifactIds.length > 0 ||
          parsed.deliverablePaths.length > 0 ||
          Boolean(parsed.fullReportPath) ||
          parsed.codeDelivery !== null
        )
      })
      .slice(0, MAX_DELEGATION_ENTRIES)
  }, [bot.id, offline, orgState?.delegations])

  const linkedArtifactIds = useMemo(() => {
    const ids = new Set<string>()
    for (const del of linkedDelegations) {
      for (const id of parseDelegationUiDeliverables(del.resultJson).artifactIds) {
        ids.add(id)
      }
    }
    return ids
  }, [linkedDelegations])

  // Show standalone artifacts produced by this employee that are not already displayed in delegation cards above.
  const standaloneArtifacts = useMemo(() => {
    if (offline) {
      return []
    }
    return artifacts
      .filter((item) => item.producerBotId === bot.id && !linkedArtifactIds.has(item.artifactId))
      .slice(0, MAX_ARTIFACT_ENTRIES)
  }, [artifacts, bot.id, linkedArtifactIds, offline])

  const totalItems = linkedDelegations.length + standaloneArtifacts.length
  const loading = !offline && (orgLoading || artifactsLoading)
  const combinedError = !offline ? (artifactsError ?? orgError ?? null) : null
  const canOpenLocalFile = effectiveTarget.kind === 'local'

  const handleRefresh = () => {
    void Promise.all([refreshOrg(), loadArtifacts()])
  }

  return (
    <section data-pelago-employee-deliverables="" className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5 text-3xs font-semibold uppercase tracking-wider text-muted-foreground">
          <FileCheck2 className="size-3 shrink-0" aria-hidden />
          <span className="truncate">
            {t('pelago.desk.deliverablesAndEvidence', 'Deliverables & Evidence')}
          </span>
          {totalItems > 0 ? (
            <Badge variant="secondary" className="shrink-0">
              {totalItems}
            </Badge>
          ) : null}
        </div>
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          disabled={offline || loading}
          aria-label={t('pelago.desk.deliverablesRefresh', 'Refresh deliverables')}
          onClick={handleRefresh}
        >
          {loading ? (
            <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden />
          ) : (
            <RefreshCw className="size-3" aria-hidden />
          )}
        </Button>
      </div>

      <div className="space-y-2.5 rounded-xl border border-border/80 bg-background/60 p-3">
        {offline ? (
          <p className="text-2xs leading-relaxed text-muted-foreground">
            {t(
              'pelago.desk.deliverablesOffline',
              'Host offline — reconnect to view shared deliverables and verified evidence.'
            )}
          </p>
        ) : loading && totalItems === 0 ? (
          <p className="text-2xs text-muted-foreground">
            {t('pelago.desk.deliverablesLoading', 'Loading deliverables & verified evidence…')}
          </p>
        ) : combinedError && totalItems === 0 ? (
          <div className="flex items-start gap-1.5 rounded-lg border border-destructive/30 bg-destructive/10 p-2 text-3xs text-destructive">
            <AlertCircle className="mt-0.5 size-3 shrink-0" aria-hidden />
            <span className="min-w-0 flex-1 break-words">{combinedError}</span>
          </div>
        ) : totalItems === 0 ? (
          <p className="text-2xs leading-relaxed text-muted-foreground">
            {t(
              'pelago.desk.deliverablesEmpty',
              'No shared deliverables or verified evidence linked to this employee yet.'
            )}
          </p>
        ) : (
          <>
            {linkedDelegations.length > 0 ? (
              <div className="space-y-1.5">
                <div className="text-3xs font-medium text-muted-foreground">
                  {t('pelago.desk.deliverablesDelegationSection', 'Delegation Deliverables')}
                </div>
                <div className="space-y-1.5">
                  {linkedDelegations.map((item) => (
                    <div
                      key={item.delegationId}
                      className="space-y-1 rounded-lg border border-border/60 bg-muted/20 p-2"
                    >
                      <div className="truncate text-2xs font-medium text-foreground">
                        {item.title}
                      </div>
                      <PelagoDelegationDeliverablesStrip
                        resultJson={item.resultJson}
                        assigneeBotId={item.assigneeBotId}
                        expanded
                        canOpenLocalFile={canOpenLocalFile}
                        onInspectArtifact={(evidence) =>
                          setSelectedEvidence({ evidence, title: item.title })
                        }
                      />
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {standaloneArtifacts.length > 0 ? (
              <div className="space-y-1.5">
                <div className="text-3xs font-medium text-muted-foreground">
                  {t('pelago.desk.deliverablesArtifactsSection', 'Verified Evidence')}
                </div>
                <div className="space-y-1.5">
                  {standaloneArtifacts.map((artifact) => {
                    const isWebArtifact =
                      artifact.metadata?.provider === 'pelago_web_fetch' ||
                      artifact.metadata?.provider === 'pelago_web_verified'
                    const isWebSnapshotOnly =
                      artifact.metadata?.provider === 'pelago_web_fetch' &&
                      artifact.verification.totalClaims === 0
                    const coverage = `${Math.round(artifact.verification.groundingRate * 100)}%`
                    return (
                    <button
                      key={artifact.artifactId}
                      type="button"
                      data-pelago-employee-artifact={artifact.artifactId}
                      onClick={() =>
                        setSelectedEvidence({
                          evidence: {
                            artifactId: artifact.artifactId,
                            verdict: artifact.verification.verdict
                          },
                          title: artifact.title
                        })
                      }
                      className="flex w-full min-w-0 flex-col gap-1 rounded-lg border border-border/60 bg-card/70 p-2 text-left transition-colors hover:border-primary/45 hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <div className="flex min-w-0 flex-wrap items-center justify-between gap-1.5">
                        <span className="flex min-w-0 flex-1 items-center gap-1 text-2xs font-medium text-foreground">
                          {isWebArtifact ? (
                            <Globe className="size-3 shrink-0 text-primary" aria-hidden />
                          ) : null}
                          <span className="truncate">{artifact.title}</span>
                        </span>
                        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1">
                          {isWebSnapshotOnly ? (
                            <Badge variant="secondary">
                              {t('pelago.evidence.webSnapshotUnverified', 'Web snapshot · Unverified')}
                            </Badge>
                          ) : (
                            <>
                              {isWebArtifact &&
                              artifact.verification.totalClaims > 0 &&
                              artifact.verification.verdict === 'verified' ? (
                                <Badge variant="outline">
                                  {t('pelago.evidence.webVerifiedBadge', 'Verified web evidence')}
                                </Badge>
                              ) : null}
                              <PelagoVerificationBadge
                                verdict={artifact.verification.verdict}
                                groundedCount={artifact.verification.groundedCount}
                                totalClaims={artifact.verification.totalClaims}
                              />
                              <span className="font-mono text-3xs tabular-nums text-muted-foreground">
                                {coverage}
                              </span>
                            </>
                          )}
                          <PelagoVisionOcrBadge
                            method={
                              typeof artifact.metadata?.extractionMethod === 'string'
                                ? artifact.metadata.extractionMethod
                                : undefined
                            }
                          />
                        </div>
                      </div>
                      <span className="truncate font-mono text-3xs text-muted-foreground">
                        {artifact.artifactId}
                      </span>
                    </button>
                    )
                  })}
                </div>
              </div>
            ) : null}
          </>
        )}
      </div>

      <PelagoEvidenceDrawer
        evidence={selectedEvidence?.evidence ?? null}
        title={selectedEvidence?.title}
        target={effectiveTarget}
        onClose={() => setSelectedEvidence(null)}
      />
    </section>
  )
}
