// Bilingual (Chinese / English) in-app What's New drawer reading bundled Pelago release notes (zero orca.dev calls).
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Compass, ExternalLink, Palette, Sparkles, X } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle
} from '@/components/ui/sheet'
import { openHelpLink } from '@/components/sidebar/chrome/help-link-open'
import { openPelagoWelcomeWizard } from '@/components/ztc-dashboard/pelago-onboarding-preferences'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import {
  getLatestPelagoReleaseNote,
  getPelagoReleaseNote
} from '../../../shared/ztc-bots/pelago-release-notes'

type NoteLang = 'zh-Hans' | 'zh-Hant' | 'en'

function defaultNoteLang(resolvedLanguage: string | undefined): NoteLang {
  const lower = (resolvedLanguage ?? '').toLowerCase()
  if (lower.startsWith('zh')) {
    return lower.includes('hant') || lower.includes('tw') || lower.includes('hk')
      ? 'zh-Hant'
      : 'zh-Hans'
  }
  return 'en'
}

export function PelagoWhatsNewSheet({
  open,
  version,
  onOpenChange
}: {
  open: boolean
  version: string
  onOpenChange: (open: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  const { i18n } = useTranslation()
  const [langOverride, setLangOverride] = useState<NoteLang | null>(null)
  const lang = langOverride ?? defaultNoteLang(i18n.resolvedLanguage ?? i18n.language)
  const entry = getPelagoReleaseNote(version) ?? getLatestPelagoReleaseNote()

  const title =
    lang === 'zh-Hans' ? entry.titleZh : lang === 'zh-Hant' ? entry.titleZhHant : entry.titleEn
  const description =
    lang === 'zh-Hans'
      ? entry.descriptionZh
      : lang === 'zh-Hant'
        ? entry.descriptionZhHant
        : entry.descriptionEn

  const openThemes = () => {
    const state = useAppStore.getState()
    state.openSettingsTarget({ pane: 'appearance', repoId: null })
    if (state.activeView !== 'settings') {
      state.openSettingsPage()
    }
    onOpenChange(false)
  }

  const openWizard = () => {
    onOpenChange(false)
    openPelagoWelcomeWizard(1)
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" showCloseButton={false}>
        <div className="scrollbar-sleek flex h-full flex-col gap-2 overflow-y-auto pt-3 pb-4">
          <SheetHeader>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="size-4 text-muted-foreground" aria-hidden />
                <Badge variant="secondary">{entry.tag}</Badge>
              </div>
              <div className="flex items-center gap-1.5">
                <div
                  role="group"
                  aria-label={t('pelago.whatsNew.langAria', 'Release notes language')}
                  className="inline-flex rounded-md border border-border bg-muted/40 p-0.5 text-3xs"
                >
                  {(
                    [
                      ['zh-Hans', '简'],
                      ['zh-Hant', '繁'],
                      ['en', 'EN']
                    ] as const
                  ).map(([code, label]) => (
                    <button
                      key={code}
                      type="button"
                      aria-pressed={lang === code}
                      onClick={() => setLangOverride(code)}
                      className={
                        lang === code
                          ? 'rounded-sm bg-card px-2 py-0.5 font-medium text-foreground shadow-2xs'
                          : 'rounded-sm px-2 py-0.5 text-muted-foreground hover:text-foreground'
                      }
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <SheetClose asChild>
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    aria-label={t('auto.components.ui.sheet.1189e9fe0a', 'Close')}
                  >
                    <X className="size-3.5" aria-hidden />
                  </Button>
                </SheetClose>
              </div>
            </div>
            <SheetTitle>{title}</SheetTitle>
            <SheetDescription>{description}</SheetDescription>
          </SheetHeader>

          <div className="flex flex-col gap-2.5 px-4">
            {entry.highlights.map((item) => {
              const itemTitle =
                lang === 'zh-Hans'
                  ? item.titleZh
                  : lang === 'zh-Hant'
                    ? item.titleZhHant
                    : item.titleEn
              const itemSummary =
                lang === 'zh-Hans'
                  ? item.summaryZh
                  : lang === 'zh-Hant'
                    ? item.summaryZhHant
                    : item.summaryEn
              return (
                <div
                  key={item.titleEn}
                  className="rounded-xl border border-border/80 bg-card p-3.5 shadow-2xs"
                >
                  <div className="text-xs font-semibold text-foreground">{itemTitle}</div>
                  <p className="mt-1 text-2xs leading-relaxed text-muted-foreground">
                    {itemSummary}
                  </p>
                </div>
              )
            })}
          </div>

          <div className="mt-auto flex flex-col gap-2 border-t border-border px-4 pt-4">
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="outline" onClick={openThemes}>
                <Palette className="size-3.5" aria-hidden />
                <span>{t('pelago.whatsNew.browseThemes', 'Explore Themes')}</span>
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={openWizard}>
                <Compass className="size-3.5" aria-hidden />
                <span>{t('pelago.whatsNew.openWizard', 'Setup Wizard')}</span>
              </Button>
            </div>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={(event) =>
                openHelpLink(entry.releaseNotesUrl, { event, destination: 'system' })
              }
            >
              <span>
                {t('pelago.whatsNew.openGitHub', 'Full bilingual release notes on GitHub')}
              </span>
              <ExternalLink className="size-3.5" aria-hidden />
            </Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  )
}
