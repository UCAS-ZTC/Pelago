// Inline governance status & toolbar strip shown when TopBar portal controls are unavailable.
import { Building2, GitBranch, Plus, RefreshCw, ShieldCheck } from 'lucide-react'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { PelagoCompanyBackupButton } from './PelagoCompanyBackupButton'
import { PelagoOrgGroupReplyButton } from './PelagoOrgGroupReplyButton'
import type { PelagoOrgRpcTarget } from './pelago-org-client'
import type { usePelagoOrgTerminology } from './pelago-org-display'

export function PelagoOrgCompactStrip({
  viewMode,
  policyBadgeText,
  timeoutText,
  triageText,
  target,
  chiefGroupTriage,
  terms,
  loading,
  onViewModeChange,
  onCreateDept,
  onOpenTerms,
  onSettingSaved,
  onRefresh
}: {
  viewMode: 'pyramid' | 'list'
  policyBadgeText: string
  timeoutText: string
  triageText: string
  target: PelagoOrgRpcTarget
  chiefGroupTriage: boolean
  terms: ReturnType<typeof usePelagoOrgTerminology>
  loading: boolean
  onViewModeChange: (mode: 'pyramid' | 'list') => void
  onCreateDept: () => void
  onOpenTerms: () => void
  onSettingSaved: () => Promise<void>
  onRefresh: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/80 bg-card/80 px-3 py-2 text-2xs">
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex items-center gap-1.5 font-medium text-foreground">
          <ShieldCheck className="size-3.5 text-primary" aria-hidden />
          <span>{policyBadgeText}</span>
        </span>
        <span className="text-muted-foreground" aria-hidden>
          ·
        </span>
        <span className="text-muted-foreground tabular-nums">{timeoutText}</span>
        <span className="text-muted-foreground" aria-hidden>
          ·
        </span>
        <span className="text-muted-foreground">{triageText}</span>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {viewMode === 'list' ? (
          <>
            <Button size="xs" variant="outline" onClick={() => onViewModeChange('pyramid')}>
              <GitBranch className="size-3" aria-hidden />
              <span>{t('ztc.org.pyramid.viewGraph', 'Org Chart')}</span>
            </Button>
            <Button size="xs" onClick={onCreateDept}>
              <Plus className="size-3" aria-hidden />
              <span>
                {t('ztc.org.dept.newBtn', 'New {{unit}}', { unit: terms.departmentLabel })}
              </span>
            </Button>
          </>
        ) : null}
        <Button size="xs" variant="outline" onClick={onOpenTerms}>
          <Building2 className="size-3" aria-hidden />
          <span>
            {t('ztc.org.terms.btnLabel', 'Terminology ({{chief}})', {
              chief: terms.chiefLabel
            })}
          </span>
        </Button>
        <PelagoOrgGroupReplyButton
          target={target}
          terms={terms}
          chiefGroupTriage={chiefGroupTriage}
          onSaved={onSettingSaved}
        />
        {isWebClientLocation() ? (
          <PelagoCompanyBackupButton target={target} size="icon-xs" onImported={onSettingSaved} />
        ) : null}
        <Button
          size="icon-xs"
          variant="ghost"
          disabled={loading}
          aria-label={t('ztc.commandCenter.refresh', 'Refresh dashboard')}
          onClick={onRefresh}
        >
          <RefreshCw
            className={cn('size-3', loading && 'animate-spin motion-reduce:animate-none')}
            aria-hidden
          />
        </Button>
      </div>
    </div>
  )
}
