// Changes of a tool server that leave its address, keys and sign-in alone: its name, who may use it, its text.
import { useState } from 'react'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { openConnectedToolsPage } from '@/components/settings/navigation/open-connected-tools-page'
import {
  changedToolFacts,
  isToolFactsChangeValid,
  saveToolFacts,
  toolFactsOf
} from '@/components/tools-page/tool-facts'
import { ToolFactsFields } from '@/components/tools-page/ToolFactsFields'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import { ownBotHost } from '@/lib/bot-hosts'
import type { Bot } from '../../../../../../../shared/bot-types'
import type { PelagoCompanyToolRow } from '../../../../../../../shared/ztc-bots/pelago-company-tool'
import type { PelagoDepartmentRecord } from '../../../../../../../shared/ztc-bots/pelago-department-schema'
import { companyToolRefusal } from './company-tool-refusal'

export function ToolServiceDialog({
  tool,
  departments,
  bots,
  onClose,
  onChanged
}: {
  tool: PelagoCompanyToolRow
  departments: readonly PelagoDepartmentRecord[]
  bots: readonly Bot[]
  onClose: () => void
  onChanged: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const [before] = useState(() => toolFactsOf(tool))
  const [facts, setFacts] = useState(before)
  const [busy, setBusy] = useState(false)
  const change = changedToolFacts(before, facts)
  const canSave = Object.keys(change).length > 0 && isToolFactsChangeValid(change) && !busy

  const save = async (): Promise<void> => {
    setBusy(true)
    try {
      await saveToolFacts(tool, null, change)
      await onChanged()
      onClose()
    } catch (error) {
      toast.error(companyToolRefusal(error, t))
      setBusy(false)
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent surface="panel" showCloseButton busy={busy} aria-describedby={undefined} className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{t('pelago.tools.change', 'Change the tool')}</DialogTitle>
        </DialogHeader>
        <ToolFactsFields value={facts} departments={departments} bots={bots} disabled={busy} onChange={setFacts} />
        <DialogFooter>
          <Button
            type="button"
            variant="link"
            size="inline"
            className="mr-auto"
            onClick={() => openConnectedToolsPage(ownBotHost().target, tool.id)}
          >
            {t('pelago.tools.connection', 'Address and keys')}
          </Button>
          <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
            {t('ztc.cards.cancel', 'Cancel')}
          </Button>
          <Button type="button" disabled={!canSave} onClick={() => void save()}>
            {busy ? <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden /> : null}
            {t('pelago.tools.save', 'Save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
