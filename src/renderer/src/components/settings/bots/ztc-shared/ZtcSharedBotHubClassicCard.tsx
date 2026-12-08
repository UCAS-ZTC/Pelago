// Classic Card + Tabs chrome for ZtcSharedBotHubCard when rendered outside Company Desk's frameless TopBar.
import { Brain, Building2, Layers, RefreshCw, SlidersHorizontal, Sparkles } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { ZtcSharedHubTab } from '@/store/slices/ui/ui-slice-contract-core'

export function ZtcSharedBotHubClassicCard({
  hostPicker,
  loading,
  offline,
  statusFallback,
  hasData,
  currentTab,
  hasDepartmentSlot,
  memoryContent,
  soulContent,
  departmentsContent,
  defaultsContent,
  modelsContent,
  onSelectTab,
  onRefresh
}: {
  hostPicker?: React.ReactNode
  loading: boolean
  offline?: boolean
  statusFallback: React.ReactNode
  hasData: boolean
  currentTab: ZtcSharedHubTab
  hasDepartmentSlot: boolean
  memoryContent: React.ReactNode
  soulContent: React.ReactNode
  departmentsContent?: React.ReactNode
  defaultsContent: React.ReactNode
  modelsContent: React.ReactNode
  onSelectTab: (tab: ZtcSharedHubTab) => void
  onRefresh: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <Card size="sm">
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Layers className="size-4 text-muted-foreground" aria-hidden />
              <CardTitle>{t('ztc.shared.hubTitle', 'Shared Bot Hub')}</CardTitle>
              <Badge variant="secondary">{t('ztc.shared.allBotsBadge', 'All Bots')}</Badge>
            </div>
            <CardDescription>
              {t(
                'ztc.shared.hubDesc',
                'Global instructions, shared memory, shared skills, and new-bot defaults automatically inherited by every bot on this host.'
              )}
            </CardDescription>
          </div>
          <div className="flex items-center gap-2">
            {hostPicker}
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={t('ztc.shared.refreshAria', 'Refresh shared bot config')}
              disabled={loading || offline}
              onClick={onRefresh}
            >
              <RefreshCw
                className={cn('size-3.5', loading && 'animate-spin motion-reduce:animate-none')}
                aria-hidden
              />
            </Button>
          </div>
        </div>
      </CardHeader>

      <CardContent>
        {statusFallback}
        {hasData ? (
          <Tabs
            value={currentTab}
            onValueChange={(next) => {
              if (
                next === 'memory' ||
                next === 'instructions' ||
                next === 'departments' ||
                next === 'defaults' ||
                next === 'models'
              ) {
                onSelectTab(next)
              }
            }}
          >
            <div className="space-y-3">
              <TabsList className="h-auto max-w-full flex-wrap">
                <TabsTrigger value="memory">
                  <Brain className="size-3.5" aria-hidden />
                  {t('ztc.shared.tabMemory', 'Shared Memory')}
                </TabsTrigger>
                <TabsTrigger value="instructions">
                  <Sparkles className="size-3.5" aria-hidden />
                  {t('ztc.shared.tabInstructions', 'Shared Instructions')}
                </TabsTrigger>
                {hasDepartmentSlot ? (
                  <TabsTrigger value="departments">
                    <Building2 className="size-3.5" aria-hidden />
                    {t('pelago.shared.tabDeptMemory', 'Dept Memory')}
                  </TabsTrigger>
                ) : null}
                <TabsTrigger value="defaults">
                  <Layers className="size-3.5" aria-hidden />
                  {t('ztc.shared.tabDefaults', 'Skills & Defaults')}
                </TabsTrigger>
                <TabsTrigger value="models">
                  <SlidersHorizontal className="size-3.5" aria-hidden />
                  {t('ztc.shared.tabModels', 'Model Tiers & Routing')}
                </TabsTrigger>
              </TabsList>

              <TabsContent value="memory">{memoryContent}</TabsContent>
              <TabsContent value="instructions">{soulContent}</TabsContent>
              {hasDepartmentSlot ? (
                <TabsContent value="departments">{departmentsContent}</TabsContent>
              ) : null}
              <TabsContent value="defaults">{defaultsContent}</TabsContent>
              <TabsContent value="models">{modelsContent}</TabsContent>
            </div>
          </Tabs>
        ) : null}
      </CardContent>
    </Card>
  )
}
