// Role & A2A peer binding deployment dialog for 1-Click SOP Pipeline Blueprints.
import { AlertTriangle, Loader2, Play } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoA2aPeerConfig } from '../../../../shared/pelago-a2a/pelago-a2a-contract'
import type { PelagoPipelineBlueprint } from './pelago-pipeline-blueprints'
import {
  PelagoDetectedTestCommandBanner,
  PelagoPipelineWorkspaceSelect
} from './PelagoPipelineWorkspaceField'
import type { PelagoPipelinesRpcTarget } from './pelago-pipelines-client'
import type { PelagoPipelineWorkspaceOption } from './use-pelago-pipeline-actions'

export function PelagoPipelineBlueprintDeployDialog({
  selectedBp,
  missingRole,
  bots,
  roleBindings,
  enabledPeers,
  effectivePeerId,
  workspaceOptions,
  effectiveWorktreeId,
  target,
  deployMode,
  offline,
  onChangeRoleBinding,
  onChangePeerId,
  onChangeWorktreeId,
  onClose,
  onDeploy
}: {
  selectedBp: PelagoPipelineBlueprint | null
  missingRole: string | null
  bots: readonly Bot[]
  roleBindings: Record<string, string>
  enabledPeers: readonly PelagoA2aPeerConfig[]
  effectivePeerId: string
  workspaceOptions: readonly PelagoPipelineWorkspaceOption[]
  effectiveWorktreeId: string
  target: PelagoPipelinesRpcTarget
  deployMode: 'create' | 'run' | null
  offline: boolean
  onChangeRoleBinding: (slotId: string, value: string) => void
  onChangePeerId: (peerId: string) => void
  onChangeWorktreeId: (worktreeId: string) => void
  onClose: () => void
  onDeploy: (runImmediately: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  const deploying = deployMode !== null

  return (
    <Dialog open={selectedBp !== null} onOpenChange={(open) => !open && !deploying && onClose()}>
      <DialogContent size="form" busy={deploying}>
        <DialogHeader>
          <DialogTitle>
            {selectedBp ? t(selectedBp.titleKey, selectedBp.titleFallback) : ''}
          </DialogTitle>
          <DialogDescription>
            {t(
              'pelago.pipelines.bpDialogDesc',
              'Review auto-matched employee bindings before creating this SOP pipeline.'
            )}
          </DialogDescription>
        </DialogHeader>
        {selectedBp ? (
          <div className="flex flex-col gap-3 py-2">
            <div className="rounded-lg border border-border/70 bg-muted/25 px-3 py-2 font-mono text-2xs text-foreground">
              {t(selectedBp.flowPreviewKey, selectedBp.flowPreviewFallback)}
            </div>
            <div className="flex flex-col gap-2">
              {selectedBp.roles.map((slot) => (
                <div
                  key={slot.slotId}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 px-3 py-2"
                >
                  <span className="text-xs font-medium text-foreground">
                    {t(slot.labelKey, slot.labelFallback)}
                  </span>
                  <Select
                    value={roleBindings[slot.slotId] ?? slot.fallbackSelector}
                    onValueChange={(val) => onChangeRoleBinding(slot.slotId, val)}
                  >
                    <SelectTrigger
                      size="sm"
                      density="compact"
                      className="w-full min-w-[11rem] max-w-60"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="$chief">
                        {t('pelago.pipelines.targetChief', '$chief (Chief of Staff)')}
                      </SelectItem>
                      {bots.map((bot) => (
                        <SelectItem key={bot.id} value={bot.id} disabled={bot.paused}>
                          {bot.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ))}
              {missingRole ? (
                <p role="alert" className="text-xs text-foreground">
                  {t(
                    'pelago.pipelines.bpUnstaffed',
                    'Assign an active employee to {{role}} before running. You can still save this pipeline disabled.',
                    { role: missingRole }
                  )}
                </p>
              ) : null}
              {selectedBp.requiresA2aPeer ? (
                enabledPeers.length > 0 ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 px-3 py-2">
                    <span className="text-xs font-medium text-foreground">
                      {t('pelago.pipelines.bpA2aPeerLabel', 'Remote A2A Peer')}
                    </span>
                    <Select value={effectivePeerId} onValueChange={onChangePeerId}>
                      <SelectTrigger
                        size="sm"
                        density="compact"
                        className="w-full min-w-[11rem] max-w-60"
                      >
                        <SelectValue
                          placeholder={t('pelago.pipelines.pickA2aPeer', 'Select A2A peer...')}
                        />
                      </SelectTrigger>
                      <SelectContent>
                        {enabledPeers.map((peer) => (
                          <SelectItem key={peer.peerId} value={peer.peerId}>
                            {peer.name} ({peer.peerId})
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                ) : (
                  <div className="flex items-start gap-2 rounded-lg border border-[var(--status-warning-border)] bg-[var(--status-warning-background)] px-3 py-2 text-3xs text-foreground">
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                    <span>
                      {t(
                        'pelago.pipelines.bpNoA2aPeers',
                        'No enabled A2A peers registered on this host yet. You can create the blueprint now and bind a peer after configuring Cross-Team A2A.'
                      )}
                    </span>
                  </div>
                )
              ) : null}
              {selectedBp.requiresWorkspace ? (
                workspaceOptions.length > 0 ? (
                  <div className="flex flex-col gap-2 rounded-lg border border-border/60 px-3 py-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-medium text-foreground">
                        {t('pelago.pipelines.bpWorkspaceLabel', 'Target Project Workspace')}
                      </span>
                      <div className="w-full min-w-[11rem] max-w-60">
                        <PelagoPipelineWorkspaceSelect
                          value={effectiveWorktreeId}
                          options={workspaceOptions}
                          required
                          disabled={deploying}
                          onChange={onChangeWorktreeId}
                        />
                      </div>
                    </div>
                    <PelagoDetectedTestCommandBanner
                      worktreeId={effectiveWorktreeId || null}
                      target={target}
                      enabled={Boolean(selectedBp.hasShellGate && effectiveWorktreeId)}
                    />
                  </div>
                ) : (
                  <div className="flex items-start gap-2 rounded-lg border border-[var(--status-warning-border)] bg-[var(--status-warning-background)] px-3 py-2 text-3xs text-foreground">
                    <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                    <span>
                      {t(
                        'pelago.pipelines.bpNoWorkspaces',
                        'Add a Git repository or local folder workspace before running this pipeline. You can still save the blueprint now.'
                      )}
                    </span>
                  </div>
                )
              ) : null}
            </div>
          </div>
        ) : null}
        <DialogFooter>
          <Button variant="ghost" size="sm" disabled={deploying} onClick={onClose}>
            {t('pelago.common.cancel', 'Cancel')}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={deploying || offline}
            onClick={() => onDeploy(false)}
          >
            {deployMode === 'create' ? (
              <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
            ) : null}
            {t('pelago.pipelines.createOnly', 'Create Pipeline')}
          </Button>
          <Button
            size="sm"
            disabled={
              deploying ||
              offline ||
              missingRole !== null ||
              Boolean(selectedBp?.requiresA2aPeer && !effectivePeerId) ||
              Boolean(selectedBp?.requiresWorkspace && !effectiveWorktreeId)
            }
            onClick={() => onDeploy(true)}
          >
            {deployMode === 'run' ? (
              <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
            ) : (
              <Play className="size-3.5" aria-hidden />
            )}
            {t('pelago.pipelines.createAndRun', 'Create & Run Now')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
