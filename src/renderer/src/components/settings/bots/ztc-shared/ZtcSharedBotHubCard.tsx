// Settings -> Bots -> Unified Shared Bot Hub card (~/.orca/bots/_shared).
import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Brain, Layers, Loader2, RefreshCw, Save, SlidersHorizontal, Sparkles } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import {
  readZtcSharedHub,
  saveZtcSharedSoul,
  type ZtcSharedHubData,
  type ZtcSharedRuntimeTarget
} from './ztc-shared-bot-client'
import { ZtcSharedMemoryTab } from './ZtcSharedMemoryTab'
import { ZtcSharedDefaultsTab } from './ZtcSharedDefaultsTab'
import { PelagoModelRegistryHubTab } from './PelagoModelRegistryHubTab'

function joinDisplayPath(base: string, child: string): string {
  const sep = base.includes('\\') ? '\\' : '/'
  return `${base.replace(/[\\/]+$/, '')}${sep}${child}`
}

export type ZtcSharedHubTabId = 'instructions' | 'memory' | 'defaults' | 'models'

export function ZtcSharedBotHubCard({
  target,
  hostPicker,
  departmentMemoriesSlot,
  defaultTab = 'instructions',
  activeTab,
  onTabChange,
  offline
}: {
  target?: ZtcSharedRuntimeTarget
  hostPicker?: React.ReactNode
  departmentMemoriesSlot?: React.ReactNode
  defaultTab?: ZtcSharedHubTabId
  activeTab?: ZtcSharedHubTabId
  onTabChange?: (tab: ZtcSharedHubTabId) => void
  offline?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const [data, setData] = useState<ZtcSharedHubData | null>(null)
  const [soulDraft, setSoulDraft] = useState('')
  const [loading, setLoading] = useState(true)
  const [savingSoul, setSavingSoul] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [refreshTick, setRefreshTick] = useState(0)
  const dirtyRef = useRef(false)
  const mountedRef = useRef(true)
  const loadSeqRef = useRef(0)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const soulDirty = data !== null && soulDraft !== data.soul
  useEffect(() => {
    dirtyRef.current = soulDirty
  }, [soulDirty])

  const load = useCallback(
    async (preserveDirty = false) => {
      const seq = ++loadSeqRef.current
      if (mountedRef.current) {
        setLoading(true)
        setError(null)
      }
      await runWithFinally(
        async () => {
          try {
            const hub = await readZtcSharedHub(target)
            if (!mountedRef.current || loadSeqRef.current !== seq) {
              return
            }
            setData(hub)
            if (!preserveDirty || !dirtyRef.current) {
              setSoulDraft(hub.soul)
            }
          } catch (err: unknown) {
            if (!mountedRef.current || loadSeqRef.current !== seq) {
              return
            }
            setError(
              err instanceof Error
                ? err.message
                : t('ztc.shared.loadFailed', 'Failed to load shared bot configuration')
            )
          }
        },
        () => {
          if (mountedRef.current && loadSeqRef.current === seq) {
            setLoading(false)
          }
        }
      )
    },
    [t, target]
  )

  useEffect(() => {
    loadSeqRef.current += 1
    setData(null)
    setError(null)
    void load(false)
  }, [load])

  const handleSaveSoul = async (): Promise<void> => {
    if (!data) {
      return
    }
    setSavingSoul(true)
    await runWithFinally(
      async () => {
        try {
          const result = await saveZtcSharedSoul(soulDraft, data.soulSignature, target)
          if (!mountedRef.current) {
            return
          }
          if (!result.ok) {
            toast.error(
              t(
                'ztc.shared.soulConflict',
                'Shared SOUL.md changed on disk. Refreshed latest version.'
              )
            )
            setData((prev) =>
              prev ? { ...prev, soul: result.soul, soulSignature: result.soulSignature } : prev
            )
            setSoulDraft(result.soul)
            return
          }
          setData((prev) =>
            prev ? { ...prev, soul: soulDraft, soulSignature: result.soulSignature } : prev
          )
          toast.success(
            t(
              'ztc.shared.soulSaved',
              'Shared global instructions saved (hot-reloads on bots’ next turn)'
            )
          )
        } catch (err: unknown) {
          toast.error(
            err instanceof Error
              ? err.message
              : t('ztc.shared.soulSaveFailed', 'Could not save shared instructions')
          )
        }
      },
      () => setSavingSoul(false)
    )
  }

  return (
    <Card size="sm">
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Layers className="size-4 text-muted-foreground" />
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
              disabled={loading}
              onClick={() => {
                setRefreshTick((n) => n + 1)
                void load(true)
              }}
            >
              <RefreshCw className={loading ? 'size-3.5 animate-spin' : 'size-3.5'} />
            </Button>
          </div>
        </div>
      </CardHeader>

      <CardContent>
        {loading && !data ? (
          <div className="flex items-center gap-2 py-6 text-xs text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            {t('ztc.shared.loading', 'Loading shared bot configuration…')}
          </div>
        ) : error ? (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-xs text-destructive"
          >
            <span>{error}</span>
            <Button type="button" size="xs" variant="outline" onClick={() => void load(true)}>
              {t('ztc.shared.retry', 'Retry')}
            </Button>
          </div>
        ) : data ? (
          <Tabs
            {...(activeTab !== undefined
              ? {
                  value: activeTab,
                  onValueChange: (next) => onTabChange?.(next as ZtcSharedHubTabId)
                }
              : { defaultValue: defaultTab })}
          >
            <div className="space-y-3">
              <TabsList className="h-auto max-w-full flex-wrap">
                <TabsTrigger value="instructions">
                  <Sparkles className="size-3.5" />
                  {t('ztc.shared.tabInstructions', 'Shared Instructions')}
                </TabsTrigger>
                <TabsTrigger value="memory">
                  <Brain className="size-3.5" />
                  {t('ztc.shared.tabMemory', 'Shared Memory')}
                </TabsTrigger>
                <TabsTrigger value="defaults">
                  <Layers className="size-3.5" />
                  {t('ztc.shared.tabDefaults', 'Skills & Defaults')}
                </TabsTrigger>
                <TabsTrigger value="models">
                  <SlidersHorizontal className="size-3.5" />
                  {t('ztc.shared.tabModels', 'Model Tiers & Routing')}
                </TabsTrigger>
              </TabsList>

              <TabsContent value="instructions">
                <div className="space-y-2.5">
                  <Textarea
                    variant="code"
                    value={soulDraft}
                    onChange={(event) => setSoulDraft(event.target.value)}
                    rows={8}
                    aria-label={t('ztc.shared.instructionsAria', 'Shared global bot instructions')}
                  />
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-mono text-2xs text-muted-foreground">
                      {joinDisplayPath(data.folder, 'SOUL.md')}
                    </span>
                    <div className="flex items-center gap-2">
                      {soulDirty ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          disabled={savingSoul}
                          onClick={() => setSoulDraft(data.soul)}
                        >
                          {t('ztc.shared.discard', 'Discard')}
                        </Button>
                      ) : null}
                      <Button
                        type="button"
                        size="xs"
                        disabled={!soulDirty || savingSoul}
                        onClick={() => void handleSaveSoul()}
                      >
                        {savingSoul ? (
                          <Loader2 className="size-3.5 animate-spin" />
                        ) : (
                          <Save className="size-3.5" />
                        )}
                        {savingSoul
                          ? t('ztc.shared.saving', 'Saving…')
                          : t('ztc.shared.saveInstructions', 'Save instructions')}
                      </Button>
                    </div>
                  </div>
                </div>
              </TabsContent>

              <TabsContent value="memory">
                <ZtcSharedMemoryTab
                  memory={data.memory}
                  topics={data.topics}
                  target={target}
                  onReload={() => load(true)}
                />
                {departmentMemoriesSlot}
              </TabsContent>

              <TabsContent value="defaults">
                <ZtcSharedDefaultsTab
                  folder={data.folder}
                  defaults={data.defaults}
                  sharedSkills={data.sharedSkills}
                  target={target}
                  onUpdated={(next) =>
                    setData((prev) => (prev ? { ...prev, defaults: next } : prev))
                  }
                />
              </TabsContent>

              <TabsContent value="models">
                <PelagoModelRegistryHubTab
                  target={target}
                  folder={data.folder}
                  offline={offline}
                  refreshSignal={refreshTick}
                />
              </TabsContent>
            </div>
          </Tabs>
        ) : null}
      </CardContent>
    </Card>
  )
}
