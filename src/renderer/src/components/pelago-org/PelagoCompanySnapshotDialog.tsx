// Owner-only Export / Import dialog for redacted `.pelago.json` company snapshots with secret blocking & dry-run diff.
import { useId } from 'react'
import { AlertTriangle, Download, FileJson, Loader2, Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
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
  PelagoSnapshotImportPreviewPanel,
  PelagoSnapshotSecretWarningPanel
} from './PelagoCompanySnapshotPanels'
import type { PelagoOrgRpcTarget } from './pelago-org-client'
import { usePelagoCompanySnapshotDialog } from './use-pelago-company-snapshot-dialog'

export function PelagoCompanySnapshotDialog({
  open,
  target,
  onOpenChange,
  onImported
}: {
  open: boolean
  target: PelagoOrgRpcTarget
  onOpenChange: (open: boolean) => void
  onImported?: () => Promise<void> | void
}): React.JSX.Element {
  const t = useTranslate()
  const originResetCheckboxId = useId()
  const { bindFileInput, ...ctrl } = usePelagoCompanySnapshotDialog({
    open,
    target,
    onOpenChange,
    onImported
  })
  const originResetProviderList = (() => {
    const diff = ctrl.pendingImport?.diff
    if (!diff || ctrl.importMode !== 'replace' || diff.modelFabricOriginResetProviderIds.length === 0) {
      return ''
    }
    const details = diff.modelFabricOriginResetProviders
    if (details && details.length > 0) {
      return details
        .map((entry) => (entry.label && entry.label !== entry.id ? `${entry.label} (${entry.id})` : entry.id))
        .join(', ')
    }
    return diff.modelFabricOriginResetProviderIds.join(', ')
  })()

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange(true) : ctrl.closeDialog())}>
      <DialogContent
        size="list"
        scrollable
        busy={ctrl.busy}
        surface={
          ctrl.includeShellRules ||
          ctrl.includePrivateNetwork ||
          ctrl.includeAutonomousPolicy ||
          ctrl.resetOriginBoundKeys
            ? 'security'
            : undefined
        }
      >
        <DialogHeader>
          <DialogTitle>
            <span className="inline-flex items-center gap-2">
              <FileJson className="size-4 text-primary" aria-hidden />
              <span>{t('pelago.snapshot.dialogTitle', 'Company Snapshot (.pelago.json)')}</span>
            </span>
          </DialogTitle>
          <DialogDescription>
            {t(
              'pelago.snapshot.dialogDesc',
              'Owner-only export & import for org structure, governance, model overrides, shared SOUL/MEMORY, and event rules. Scans and redacts keys, webhook tokens, and local paths before download.'
            )}
          </DialogDescription>
        </DialogHeader>

        <input
          ref={bindFileInput}
          type="file"
          accept=".json,.pelago.json,application/json"
          className="hidden"
          onChange={(e) => void ctrl.handleFilePicked(e)}
        />

        <div className="space-y-3 py-1 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={ctrl.busy}
              onClick={() => void ctrl.handleExport()}
            >
              {ctrl.busyAction === 'export' ? (
                <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
              ) : (
                <Download className="size-3.5" aria-hidden />
              )}
              <span>{t('pelago.snapshot.exportBtn', 'Export snapshot')}</span>
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={ctrl.busy}
              onClick={ctrl.openFilePicker}
            >
              {ctrl.busyAction === 'preview' && !ctrl.pendingImport ? (
                <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
              ) : (
                <Upload className="size-3.5" aria-hidden />
              )}
              <span>{t('pelago.snapshot.chooseImportBtn', 'Import .pelago.json…')}</span>
            </Button>
          </div>

          {ctrl.error ? (
            <div
              role="alert"
              className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-2xs text-destructive"
            >
              {ctrl.error}
            </div>
          ) : null}

          {ctrl.pendingExport ? (
            <PelagoSnapshotSecretWarningPanel
              findings={ctrl.pendingExport.findings}
              onCancel={() => ctrl.setPendingExport(null)}
              onRedactAndExport={ctrl.handleRedactAndExport}
            />
          ) : null}

          {ctrl.pendingImport ? (
            <PelagoSnapshotImportPreviewPanel
              fileName={ctrl.pendingImport.fileName}
              diff={ctrl.pendingImport.diff}
              secretFindings={ctrl.pendingImport.secretFindings}
              importMode={ctrl.importMode}
              includeShellRules={ctrl.includeShellRules}
              includePrivateNetwork={ctrl.includePrivateNetwork}
              includeAutonomousPolicy={ctrl.includeAutonomousPolicy}
              busy={ctrl.busy}
              onModeChange={(mode) => {
                if (mode !== ctrl.importMode && !ctrl.busy && ctrl.pendingImport) {
                  void ctrl.refreshImportDiff(
                    ctrl.pendingImport.snapshot,
                    ctrl.pendingImport.fileName,
                    ctrl.pendingImport.secretFindings,
                    mode,
                    ctrl.includeShellRules,
                    false
                  )
                }
              }}
              onIncludeShellRulesChange={(next) => {
                if (next !== ctrl.includeShellRules && !ctrl.busy && ctrl.pendingImport) {
                  void ctrl.refreshImportDiff(
                    ctrl.pendingImport.snapshot,
                    ctrl.pendingImport.fileName,
                    ctrl.pendingImport.secretFindings,
                    ctrl.importMode,
                    next,
                    ctrl.includeAutonomousPolicy
                  )
                }
              }}
              onIncludePrivateNetworkChange={ctrl.setIncludePrivateNetwork}
              onIncludeAutonomousPolicyChange={(next) => {
                if (next !== ctrl.includeAutonomousPolicy && !ctrl.busy && ctrl.pendingImport) {
                  void ctrl.refreshImportDiff(
                    ctrl.pendingImport.snapshot,
                    ctrl.pendingImport.fileName,
                    ctrl.pendingImport.secretFindings,
                    ctrl.importMode,
                    ctrl.includeShellRules,
                    next
                  )
                }
              }}
            />
          ) : null}

          {ctrl.pendingImport && originResetProviderList ? (
            <div className="space-y-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3">
              <div role="alert" className="flex items-start gap-2 text-2xs text-destructive">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
                <div className="space-y-0.5">
                  <div className="font-semibold">
                    {t(
                      'pelago.org.snapshot.originResetWarningTitle',
                      'Origin-bound API keys detected'
                    )}
                  </div>
                  <p className="text-3xs text-foreground">
                    {t(
                      'pelago.org.snapshot.originResetWarningDesc',
                      'The following providers changed endpoint origin or protocol compared to your live setup: {{providers}}.',
                      { providers: originResetProviderList }
                    )}
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-2">
                <Checkbox
                  id={originResetCheckboxId}
                  className="mt-0.5"
                  checked={ctrl.resetOriginBoundKeys}
                  disabled={ctrl.busy}
                  onCheckedChange={(checked) => ctrl.setResetOriginBoundKeys(checked === true)}
                />
                <Label htmlFor={originResetCheckboxId} variant="control">
                  <span className="text-2xs">
                    {t(
                      'pelago.org.snapshot.originResetConsentLabel',
                      'Clear saved API keys for these providers and overwrite their endpoints (unchecked skips overwriting them)'
                    )}
                  </span>
                </Label>
              </div>
            </div>
          ) : null}
        </div>

        <DialogFooter>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={ctrl.busy}
            onClick={ctrl.closeDialog}
          >
            {t('pelago.common.close', 'Close')}
          </Button>
          {ctrl.pendingImport ? (
            <Button
              type="button"
              size="sm"
              disabled={ctrl.busy}
              onClick={() => void ctrl.handleApplyImport()}
            >
              {ctrl.busyAction === 'apply' ? (
                <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
              ) : null}
              <span>{t('pelago.snapshot.confirmImportBtn', 'Apply snapshot')}</span>
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
