import { ShortcutKeyCombo } from '../../ui/ShortcutKeyCombo'
import type { ShortcutKeyComboDetails } from '@/lib/keyboard/useShortcutLabel'
import logo from '../../../../../../resources/logo.svg'
import { useTranslate } from '@/i18n/use-translate'
import { usePelagoTopBarMounted } from '@/pelago-shell/pelago-topbar-context'

export type LandingShortcutItem = {
  id: string
  shortcut: ShortcutKeyComboDetails
  action: string
}

export function LandingBrand(): React.JSX.Element {
  const t = useTranslate()
  const topbarMounted = usePelagoTopBarMounted()
  const titleText = t('auto.components.Landing.6ca6ff404e', 'PELAGO')
  return (
    <>
      <div className="flex size-18 items-center justify-center rounded-2xl border border-border/80 bg-foreground text-background shadow-sm">
        <img
          src={logo}
          alt={t('auto.components.Landing.520304a067', 'Pelago logo')}
          className="size-11 dark:invert"
        />
      </div>
      {topbarMounted ? (
        <h2 className="text-3xl font-semibold tracking-tight text-foreground">{titleText}</h2>
      ) : (
        <h1 className="text-4xl font-bold tracking-tight text-foreground">{titleText}</h1>
      )}
    </>
  )
}

export function LandingShortcutList({
  shortcuts
}: {
  shortcuts: readonly LandingShortcutItem[]
}): React.JSX.Element {
  return (
    <div className="mt-4 w-full max-w-xs space-y-2 rounded-xl border border-border bg-card/90 px-4 py-3 shadow-xs">
      {shortcuts.map((shortcut) => (
        <div key={shortcut.id} className="grid grid-cols-[1fr_auto] items-center gap-3">
          <span className="text-xs text-muted-foreground">{shortcut.action}</span>
          <ShortcutKeyCombo keys={shortcut.shortcut.keys} doubleTap={shortcut.shortcut.doubleTap} />
        </div>
      ))}
    </div>
  )
}
