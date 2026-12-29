// Modal dialog surfacing the 30-day Git Hotspot One-Click Team Builder & Heterogeneous Cross-Review proposal.
import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertCircle, Flame, Loader2, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import {
  fetchPelagoHotspotTeamProposal,
  type PelagoHotspotTeamProposalRpcResponse,
  type PelagoOrgRpcTarget
} from './pelago-org-client'

export function PelagoHotspotTeamDialog({
  open,
  target,
  onClose
}: {
  open: boolean
  target: PelagoOrgRpcTarget
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [data, setData] = useState<PelagoHotspotTeamProposalRpcResponse | null>(null)
  const [selectedWorkspace, setSelectedWorkspace] = useState<string>('')
  const selectedWorkspaceRef = useRef<string>('')

  const runScan = useCallback(
    async (workspaceDir?: string) => {
      setLoading(true)
      setError(null)
      try {
        const res = await fetchPelagoHotspotTeamProposal(target, {
          ...(workspaceDir ? { workspaceDir } : {}),
          windowDays: 30,
          maxModules: 4
        })
        setData(res)
        selectedWorkspaceRef.current = res.workspaceDir
        setSelectedWorkspace(res.workspaceDir)
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setLoading(false)
      }
    },
    [target]
  )

  useEffect(() => {
    if (open) {
      void runScan(selectedWorkspaceRef.current || undefined)
    }
  }, [open, runScan])

  const proposal = data?.proposal ?? null

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            <span className="inline-flex items-center gap-2">
              <Flame className="size-4 text-primary" aria-hidden />
              <span>{t('w209.hotspotTeamTitle', '30-Day Git Hotspot Team Builder')}</span>
            </span>
          </DialogTitle>
          <DialogDescription>
            {t(
              'w209.hotspotTeamDescription',
              'Pelago looks at recent commits (not at sensitive files), finds the parts that change most, and suggests who should own each and a different model to review it.'
            )}
          </DialogDescription>
        </DialogHeader>

        {data?.availableWorkspaces.length ? (
          <div className="flex items-center gap-2">
            <select
              aria-label={t('w209.hotspotWorkspaceLabel', 'Workspace')}
              value={selectedWorkspace}
              onChange={(ev) => {
                const next = ev.target.value
                selectedWorkspaceRef.current = next
                setSelectedWorkspace(next)
                void runScan(next)
              }}
              className="h-8 flex-1 rounded-md border border-border bg-background px-2.5 text-xs text-foreground"
            >
              {data.availableWorkspaces.map((ws) => (
                <option key={ws.rootPath} value={ws.rootPath}>
                  {ws.name} ({ws.rootPath})
                </option>
              ))}
            </select>
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={loading}
              onClick={() => void runScan(selectedWorkspace || undefined)}
            >
              <RefreshCw className="size-3" aria-hidden />
              <span>{t('w209.hotspotRescan', 'Rescan')}</span>
            </Button>
          </div>
        ) : null}

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden />
            <span>{t('w209.hotspotScanning', 'Analyzing 30-day Git hotspots…')}</span>
          </div>
        ) : error ? (
          <div className="flex items-center gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive">
            <AlertCircle className="size-4 shrink-0" aria-hidden />
            <span>{error}</span>
          </div>
        ) : proposal ? (
          <div className="flex max-h-96 flex-col gap-3 overflow-y-auto scrollbar-sleek pr-1 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="secondary">
                {t('w209.hotspotCommitsCount', '{{count}} commits ({{days}}d)', {
                  count: proposal.commitsAnalyzed,
                  days: proposal.windowDays
                })}
              </Badge>
              {proposal.heterogeneousCrossReviewVerified ? (
                <Badge variant="secondary">
                  <ShieldCheck className="mr-1 size-3 text-primary" aria-hidden />
                  {t(
                    'w209.heterogeneousReviewVerified',
                    'Checked by models from different makers ({{families}})',
                    { families: proposal.distinctModelFamilies.length }
                  )}
                </Badge>
              ) : (
                <Badge variant="warning">
                  <ShieldAlert className="mr-1 size-3" aria-hidden />
                  {t('w209.singleFamilyAdvisory', 'Single model family configured')}
                </Badge>
              )}
            </div>

            {proposal.advisoryNote ? (
              <p className="rounded-md border border-border bg-muted/40 px-3 py-2 text-muted-foreground">
                {proposal.advisoryNote}
              </p>
            ) : null}

            {proposal.teamRoles.length === 0 ? (
              <p className="py-4 text-center text-muted-foreground">
                {t('w209.hotspotNoCommits', 'No Git commits found in the last 30 days for this workspace.')}
              </p>
            ) : (
              <div className="flex flex-col gap-2">
                {proposal.teamRoles.map((role) => (
                  <div
                    key={role.roleId}
                    className="rounded-lg border border-border bg-card p-3 text-card-foreground"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-medium text-foreground">
                        {role.name} · <span className="text-muted-foreground">{role.title}</span>
                      </div>
                      <Badge variant="outline">{role.ownedModules.join(', ')}</Badge>
                    </div>
                    <p className="mt-1 text-muted-foreground">{role.rationale}</p>
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-3xs">
                      <Badge variant="secondary">
                        {t('pelago.org.hotspot.authorBadge', 'Author: {{model}}', {
                          model: `${role.authorModel.family}/${role.authorModel.tier}`
                        })}
                      </Badge>
                      <Badge variant="secondary">
                        {t('pelago.org.hotspot.reviewerBadge', 'Reviewer: {{model}}', {
                          model: `${role.reviewerModel.family}/${role.reviewerModel.tier}`
                        })}
                      </Badge>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : null}

        <DialogFooter>
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            {t('common.close', 'Close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
