// The two questions around a matter with open parts: before it is stopped, and when it is accepted while parts go on.
import { useState } from 'react'
import type { ConfirmationDialogContextValue } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import type {
  MatterStopItem,
  MatterStopPreview,
  OpenPartsChoice
} from '../../../../shared/ztc-bots/pelago-matter-stop-contract'
import { effectLine, shortLines, stopItemLine } from './pelago-matter-stop-words'

function Lines({ title, lines }: { title: string; lines: readonly string[] }): React.JSX.Element {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-xs font-medium text-muted-foreground">{title}</span>
      <ul className="flex min-w-0 flex-col gap-0.5">
        {lines.map((line, index) => (
          <li key={`${index}:${line}`} className="min-w-0 break-words text-[13px] leading-snug text-foreground">
            {line}
          </li>
        ))}
      </ul>
    </div>
  )
}

export function askToStopMatter(
  confirm: ConfirmationDialogContextValue,
  t: Translate,
  preview: MatterStopPreview
): Promise<boolean> {
  return confirm({
    title: t('pelago.org.matterStop.title', 'Stop this matter?'),
    description: t('pelago.org.matterStop.kept', 'Finished parts and files stay.'),
    details: (
      <div className="flex min-w-0 flex-col gap-3" data-pelago-matter-stop-details="">
        <Lines
          title={t('pelago.org.matterStop.below', 'These stop as well ({{count}}):', {
            count: preview.below.length
          })}
          lines={shortLines(preview.below.map((item) => stopItemLine(item, t)), t)}
        />
        {preview.cannotTakeBack.length > 0 ? (
          <Lines
            title={t('pelago.org.matterStop.cannotTakeBack', 'Cannot be taken back:')}
            lines={shortLines(preview.cannotTakeBack.map((effect) => effectLine(effect, t)), t)}
          />
        ) : null}
      </div>
    ),
    confirmLabel: t('ztc.org.delegation.cancel', 'Stop this matter'),
    cancelLabel: t('pelago.org.matterStop.back', 'Back'),
    confirmVariant: 'destructive'
  })
}

function OpenPartsChoiceFields({
  parts,
  onChoice
}: {
  parts: readonly MatterStopItem[]
  onChoice: (choice: OpenPartsChoice) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [choice, setChoice] = useState<OpenPartsChoice>('keep')
  const options: [OpenPartsChoice, string][] = [
    ['keep', t('pelago.org.openParts.keep', 'Accept, the rest goes on')],
    ['stop', t('pelago.org.openParts.stop', 'Accept and stop the rest')]
  ]
  return (
    <div className="flex min-w-0 flex-col gap-3" data-pelago-open-parts="">
      <Lines
        title={t('pelago.org.openParts.list', 'In progress:')}
        lines={shortLines(parts.map((item) => stopItemLine(item, t)), t)}
      />
      <RadioGroup
        value={choice}
        aria-label={t('pelago.org.openParts.choice', 'Open parts')}
        onValueChange={(value) => {
          const next: OpenPartsChoice = value === 'stop' ? 'stop' : 'keep'
          setChoice(next)
          onChoice(next)
        }}
      >
        {options.map(([value, label]) => (
          <label key={value} className="flex cursor-pointer items-center gap-2 text-[13px] text-foreground">
            <RadioGroupItem value={value} />
            <span>{label}</span>
          </label>
        ))}
      </RadioGroup>
    </div>
  )
}

/** Null when the owner goes back. */
export async function askAboutOpenParts(
  confirm: ConfirmationDialogContextValue,
  t: Translate,
  parts: readonly MatterStopItem[]
): Promise<OpenPartsChoice | null> {
  let choice: OpenPartsChoice = 'keep'
  const isAccepted = await confirm({
    title: t('pelago.org.openParts.title', 'Open parts: {{count}}', { count: parts.length }),
    details: <OpenPartsChoiceFields parts={parts} onChoice={(next) => (choice = next)} />,
    confirmLabel: t('ztc.org.delegation.accept', 'Accept'),
    cancelLabel: t('pelago.org.matterStop.back', 'Back')
  })
  return isAccepted ? choice : null
}
