// Who answers first in the channel of a department or squad when nobody is named. Not an approval, so it stays here.
import { Users } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import type { ResolvedPelagoOrgTerminology } from '../../../../shared/ztc-bots/pelago-org-terminology'
import type { PelagoOrgRpcTarget } from './pelago-org-client'
import { usePelagoOrgSettingSave } from './use-pelago-org-setting-save'

export function PelagoOrgGroupReplyButton({
  target,
  terms,
  chiefGroupTriage,
  showLabel = true,
  onSaved
}: {
  target: PelagoOrgRpcTarget
  terms: ResolvedPelagoOrgTerminology
  chiefGroupTriage: boolean
  showLabel?: boolean
  onSaved: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const { saving, save } = usePelagoOrgSettingSave(target, onSaved)
  const label = t('ztc.org.supervision.groupReplies', 'Channel replies')
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          size={showLabel ? 'xs' : 'icon-xs'}
          variant="outline"
          title={label}
          aria-label={label}
        >
          <Users className="size-3" aria-hidden />
          {showLabel ? <span>{label}</span> : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80" aria-label={label}>
        <div className="flex items-start justify-between gap-3 p-3">
          <div className="min-w-0 space-y-1">
            <Label htmlFor="pelago-gov-triage" variant="control">
              {t(
                'ztc.org.supervision.groupTriageTitle',
                '{{lead}}-First {{unit}}/{{squad}} Triage',
                {
                  lead: terms.leadLabel,
                  unit: terms.departmentLabel,
                  squad: terms.squadLabel
                }
              )}
            </Label>
            <p id="pelago-gov-triage-hint" className="text-xs leading-relaxed text-muted-foreground">
              {t(
                'ztc.org.supervision.groupTriageDesc',
                'When nobody is @mentioned in a {{unit}} or {{squad}} channel, its {{lead}} or the {{label}} answers first and shares out the work, so that not everyone replies at once.',
                {
                  unit: terms.departmentLabel,
                  squad: terms.squadLabel,
                  lead: terms.leadLabel,
                  label: terms.chiefLabel
                }
              )}
            </p>
          </div>
          <Switch
            id="pelago-gov-triage"
            checked={chiefGroupTriage}
            disabled={saving}
            aria-describedby="pelago-gov-triage-hint"
            onCheckedChange={(checked) =>
              void save(
                { chiefGroupTriage: checked },
                t('ztc.org.supervision.saved', 'Settings saved.')
              )
            }
          />
        </div>
      </PopoverContent>
    </Popover>
  )
}
