import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { editor } from 'monaco-editor'
import { LoaderCircle, Sparkles, Square, X } from 'lucide-react'
import { useModelFabricProviders } from '@/components/bots/use-model-fabric-providers'
import { providerNeedsApiKey } from '@/components/settings/bots/ztc-shared/pelago-model-fabric-labels'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { monaco } from '@/lib/editor/monaco/monaco-setup'
import { useAppStore } from '@/store/index'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import { isModelFabricSelectionRunnable } from '../../../../../shared/model-fabric/model-fabric-readiness'
import {
  PELAGO_ROUTE_GROUP_PROVIDER_ID,
  type ModelFabricSelection
} from '../../../../../shared/model-fabric/model-fabric-schemas'

type ModelOption = {
  key: string
  providerId: string
  modelId: string
  label: string
}

type MonacoInlineRewriteWidgetProps = {
  editor: editor.IStandaloneCodeEditor | null
  visible: boolean
  anchorLine: number
  streaming: boolean
  errorMessage: string | null
  onSubmit: (instruction: string, model: ModelFabricSelection | null) => void
  onStop: () => void
  onCancel: () => void
}

const PREFERRED_WIDGET_WIDTH_PX = 430
const MIN_WIDGET_WIDTH_PX = 240
const WIDGET_RIGHT_MARGIN_PX = 24

function encodeModelKey(providerId: string, modelId: string): string {
  return `${providerId}\u0000${modelId}`
}

function clampWidgetWidthFromLayout(
  layout: Pick<editor.EditorLayoutInfo, 'contentWidth' | 'width' | 'contentLeft'> | null | undefined
): number {
  const contentWidth =
    typeof layout?.contentWidth === 'number' && Number.isFinite(layout.contentWidth)
      ? layout.contentWidth
      : typeof layout?.width === 'number' && Number.isFinite(layout.width)
        ? layout.width - (typeof layout?.contentLeft === 'number' ? layout.contentLeft : 0)
        : PREFERRED_WIDGET_WIDTH_PX
  if (contentWidth <= 0) {
    return PREFERRED_WIDGET_WIDTH_PX
  }
  const maxForPane = Math.floor(contentWidth - WIDGET_RIGHT_MARGIN_PX)
  if (maxForPane >= MIN_WIDGET_WIDTH_PX) {
    return Math.min(PREFERRED_WIDGET_WIDTH_PX, maxForPane)
  }
  return Math.max(180, Math.min(PREFERRED_WIDGET_WIDTH_PX, Math.floor(contentWidth - 8)))
}

function readClampedWidgetWidth(mountedEditor: editor.IStandaloneCodeEditor | null): number {
  if (!mountedEditor || typeof mountedEditor.getLayoutInfo !== 'function') {
    return PREFERRED_WIDGET_WIDTH_PX
  }
  return clampWidgetWidthFromLayout(mountedEditor.getLayoutInfo())
}

export function MonacoInlineRewriteWidget({
  editor: mountedEditor,
  visible,
  anchorLine,
  streaming,
  errorMessage,
  onSubmit,
  onStop,
  onCancel
}: MonacoInlineRewriteWidgetProps): React.JSX.Element | null {
  const t = useTranslate()
  const defaultModelFabric = useAppStore((s) => s.settings?.pelagoDefaultModelFabric ?? null)
  const { providers, routeGroups, loading } = useModelFabricProviders({
    hostId: LOCAL_EXECUTION_HOST_ID,
    enabled: visible
  })

  const [widgetNode] = useState<HTMLDivElement | null>(() =>
    typeof document !== 'undefined' ? document.createElement('div') : null
  )
  const [instruction, setInstruction] = useState('')
  const [pickedModelKey, setPickedModelKey] = useState<string | null>(null)
  const [layoutWidgetWidth, setLayoutWidgetWidth] = useState<number | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const widgetRef = useRef<editor.IContentWidget | null>(null)
  const positionRef = useRef<editor.IContentWidgetPosition | null>(null)

  const modelOptions = useMemo<ModelOption[]>(() => {
    const items: ModelOption[] = []
    for (const group of routeGroups) {
      if (!group.enabled || group.targets.length === 0) {
        continue
      }
      const hasReady = group.targets.some((item) => {
        const provider = providers.find((p) => p.id === item.providerId)
        return provider !== undefined && provider.enabled && !providerNeedsApiKey(provider)
      })
      if (!hasReady) {
        continue
      }
      items.push({
        key: encodeModelKey(PELAGO_ROUTE_GROUP_PROVIDER_ID, group.id),
        providerId: PELAGO_ROUTE_GROUP_PROVIDER_ID,
        modelId: group.id,
        label: `${t('pelago.inlineRewrite.routeGroupPrefix', 'Route')} · ${group.label}`
      })
    }
    for (const provider of providers) {
      if (!provider.enabled || providerNeedsApiKey(provider)) {
        continue
      }
      for (const model of provider.models) {
        if (model.enabled === false) {
          continue
        }
        items.push({
          key: encodeModelKey(provider.id, model.id),
          providerId: provider.id,
          modelId: model.id,
          label: `${provider.label} · ${model.displayName || model.id}`
        })
      }
    }
    return items
  }, [providers, routeGroups, t])

  const activeModel = useMemo<ModelOption | null>(() => {
    if (pickedModelKey) {
      const picked = modelOptions.find((item) => item.key === pickedModelKey)
      if (picked) {
        return picked
      }
    }
    if (defaultModelFabric && isModelFabricSelectionRunnable(defaultModelFabric, providers, routeGroups)) {
      const key = encodeModelKey(defaultModelFabric.providerId, defaultModelFabric.modelId)
      const matched = modelOptions.find((item) => item.key === key)
      if (matched) {
        return matched
      }
    }
    return modelOptions[0] ?? null
  }, [defaultModelFabric, modelOptions, pickedModelKey, providers, routeGroups])

  const effectiveModel = useMemo<ModelFabricSelection | null>(() => {
    if (activeModel) {
      return { providerId: activeModel.providerId, modelId: activeModel.modelId }
    }
    if (loading && defaultModelFabric?.providerId && defaultModelFabric?.modelId) {
      return {
        providerId: defaultModelFabric.providerId,
        modelId: defaultModelFabric.modelId
      }
    }
    return null
  }, [activeModel, defaultModelFabric, loading])

  useEffect(() => {
    if (!mountedEditor || !visible || !widgetNode) {
      positionRef.current = null
      widgetRef.current = null
      return
    }
    positionRef.current = {
      position: { lineNumber: anchorLine, column: 1 },
      preference: [
        monaco.editor.ContentWidgetPositionPreference.ABOVE,
        monaco.editor.ContentWidgetPositionPreference.BELOW
      ]
    }
    const widget: editor.IContentWidget = {
      allowEditorOverflow: true,
      suppressMouseDown: false,
      getId: () => 'pelago.inlineRewrite.promptWidget',
      getDomNode: () => widgetNode,
      getPosition: () => positionRef.current
    }
    widgetRef.current = widget
    mountedEditor.addContentWidget(widget)
    const frame = window.requestAnimationFrame(() => {
      textareaRef.current?.focus()
    })
    return () => {
      window.cancelAnimationFrame(frame)
      mountedEditor.removeContentWidget(widget)
      if (widgetRef.current === widget) {
        widgetRef.current = null
      }
    }
  }, [anchorLine, mountedEditor, visible, widgetNode])

  useEffect(() => {
    if (!mountedEditor || !visible || !widgetRef.current) {
      return
    }
    positionRef.current = {
      position: { lineNumber: anchorLine, column: 1 },
      preference: [
        monaco.editor.ContentWidgetPositionPreference.ABOVE,
        monaco.editor.ContentWidgetPositionPreference.BELOW
      ]
    }
    mountedEditor.layoutContentWidget(widgetRef.current)
  }, [anchorLine, errorMessage, layoutWidgetWidth, mountedEditor, streaming, visible])

  useEffect(() => {
    if (!mountedEditor || !visible) {
      return
    }
    const updateWidth = (
      layout?: Pick<editor.EditorLayoutInfo, 'contentWidth' | 'width' | 'contentLeft'>
    ): void => {
      const next = layout ? clampWidgetWidthFromLayout(layout) : readClampedWidgetWidth(mountedEditor)
      setLayoutWidgetWidth(next)
      if (widgetRef.current) {
        mountedEditor.layoutContentWidget(widgetRef.current)
      }
    }
    const layoutDisposable =
      typeof mountedEditor.onDidLayoutChange === 'function'
        ? mountedEditor.onDidLayoutChange((layoutInfo) => updateWidth(layoutInfo))
        : null
    let resizeObserver: ResizeObserver | null = null
    const containerDom =
      typeof mountedEditor.getContainerDomNode === 'function'
        ? mountedEditor.getContainerDomNode()
        : null
    if (containerDom && typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => updateWidth())
      resizeObserver.observe(containerDom)
    }
    return () => {
      layoutDisposable?.dispose()
      resizeObserver?.disconnect()
      setLayoutWidgetWidth(null)
    }
  }, [mountedEditor, visible])

  if (!visible || !widgetNode) {
    return null
  }

  const clampedWidthPx = layoutWidgetWidth ?? readClampedWidgetWidth(mountedEditor)

  const handleSubmit = (): void => {
    if (streaming || !instruction.trim() || !effectiveModel) {
      return
    }
    onSubmit(instruction, effectiveModel)
  }

  return createPortal(
    <div
      data-slot="pelago-inline-rewrite-widget"
      style={{ width: `${clampedWidthPx}px` }}
      onMouseDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          if (streaming) {
            onStop()
          } else {
            onCancel()
          }
        }
      }}
      className="z-40 box-border flex max-w-[min(430px,calc(100vw-3rem))] flex-col gap-2 rounded-lg border border-border bg-popover p-2.5 text-popover-foreground shadow-floating"
    >
      <div className="flex min-w-0 items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-foreground">
          <Sparkles className="size-3.5 shrink-0 text-primary" aria-hidden />
          <span className="truncate">{t('pelago.inlineRewrite.title', 'AI Inline Rewrite')}</span>
          {streaming ? (
            <span className="inline-flex shrink-0 items-center gap-1 text-2xs font-normal text-muted-foreground">
              <LoaderCircle className="size-3 animate-spin" aria-hidden />
              <span>{t('pelago.inlineRewrite.generating', 'Generating rewrite…')}</span>
            </span>
          ) : null}
        </div>
        <Button
          type="button"
          size="icon-xs"
          variant="ghost"
          className="shrink-0"
          aria-label={t('pelago.inlineRewrite.close', 'Close')}
          onClick={() => (streaming ? onStop() : onCancel())}
        >
          <X className="size-3.5" aria-hidden />
        </Button>
      </div>

      <textarea
        ref={textareaRef}
        rows={2}
        disabled={streaming}
        value={instruction}
        aria-label={t('pelago.inlineRewrite.instructionAria', 'AI inline rewrite instruction')}
        placeholder={t(
          'pelago.inlineRewrite.placeholder',
          'Describe changes to the selected code… (Enter to generate, Shift+Enter for newline)'
        )}
        onChange={(event) => setInstruction(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
            event.preventDefault()
            event.stopPropagation()
            handleSubmit()
          }
        }}
        className="max-h-28 min-h-14 w-full resize-none rounded-md border border-border bg-background px-2.5 py-1.5 text-xs text-foreground placeholder:text-muted-foreground focus:border-ring focus:outline-none disabled:opacity-60"
      />

      {errorMessage ? (
        <div role="alert" className="rounded border border-destructive/40 bg-destructive/10 px-2 py-1 text-2xs text-destructive">
          {errorMessage}
        </div>
      ) : null}

      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0 flex-1">
          {modelOptions.length > 0 ? (
            <select
              aria-label={t('pelago.inlineRewrite.modelAria', 'Select Model Routing Center model')}
              disabled={streaming}
              value={activeModel?.key ?? ''}
              onChange={(event) => setPickedModelKey(event.target.value)}
              className="h-6 w-full max-w-full truncate rounded border border-border bg-muted/60 px-2 text-2xs text-foreground focus:border-ring focus:outline-none"
            >
              {modelOptions.map((option) => (
                <option key={option.key} value={option.key}>
                  {option.label}
                </option>
              ))}
            </select>
          ) : (
            <span className="block truncate text-2xs text-muted-foreground">
              {loading
                ? '…'
                : t('pelago.inlineRewrite.noModels', 'Configure a model in Model Routing Center first')}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {streaming ? (
            <Button type="button" size="xs" variant="outline" onClick={onStop}>
              <Square className="size-3" aria-hidden />
              <span>{t('pelago.inlineRewrite.stop', 'Stop')}</span>
            </Button>
          ) : (
            <Button
              type="button"
              size="xs"
              variant="default"
              disabled={!instruction.trim() || !effectiveModel}
              onClick={handleSubmit}
            >
              <span>{t('pelago.inlineRewrite.generate', 'Generate')}</span>
            </Button>
          )}
        </div>
      </div>
    </div>,
    widgetNode
  )
}
