// Sortable, context-menu-enabled editor & browser preview tab strip for PelagoIdeSplitStage.
import { useCallback, useMemo, useRef } from 'react'
import { DndContext, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import { SortableContext, arrayMove, horizontalListSortingStrategy, useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Columns2, FileDiff, FilePlus2, Laptop, Loader2, Pin, PinOff, SplitSquareHorizontal, X } from 'lucide-react'
import { BrowserFavicon } from '@/components/browser-pane/describe-page/browser-favicon'
import { getEditorDisplayLabel } from '@/components/editor/panel/header/editor-labels'
import { FileTypeIcon } from '@/components/icons/FileTypeIcon'
import { getBrowserTabLabel } from '@/components/tab-bar/browser-tabs/browser-tab-label'
import { getClientHostedBrowserRowLabel } from '@/components/tab-bar/browser-tabs/client-hosted-browser-row-label'
import { Button } from '@/components/ui/button'
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from '@/components/ui/context-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { isBlankBrowserUrl } from '@/lib/browser/palette/browser-palette-search'
import { cn } from '@/lib/class-names'
import { basename } from '@/lib/path'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import type { ClientHostedBrowserRow } from '../../../shared/browser/client-hosting/client-hosted-browser-rows'
import type { BrowserWorkspace } from '../../../shared/browser/workspaces/browser-workspace-types'
import type { PelagoIdeSplitPane } from './pelago-ide-split-store'

export type PelagoIdeStageTabItem =
  | { kind: 'file'; key: string; file: OpenFile }
  | { kind: 'browser'; key: string; browserTab: BrowserWorkspace }
  | { kind: 'client-browser'; key: string; row: ClientHostedBrowserRow }

function resolveTabMeta(item: PelagoIdeStageTabItem, t: ReturnType<typeof useTranslate>) {
  if (item.kind === 'browser') {
    const label = getBrowserTabLabel(item.browserTab, t)
    return { label, title: item.browserTab.url || label, isDirty: false, isPreview: false }
  }
  if (item.kind === 'client-browser') {
    const label = getClientHostedBrowserRowLabel(item.row, t)
    return { label, title: item.row.url || label, isDirty: false, isPreview: false }
  }
  const { file } = item
  const isSynthetic =
    file.mode === 'conflict-review' ||
    file.mode === 'git-graph' ||
    file.mode === 'check-details' ||
    (file.mode === 'diff' &&
      (file.diffSource === 'combined-all' ||
        file.diffSource === 'combined-uncommitted' ||
        file.diffSource === 'combined-branch' ||
        file.diffSource === 'combined-commit' ||
        file.relativePath === 'All Changes'))
  const label =
    file.mode === 'diff' && !file.diffSource && file.relativePath === 'All Changes'
      ? t('auto.components.editor.editorLabels.allChanges', 'All Changes')
      : getEditorDisplayLabel(file, 'fileName', t) || basename(file.relativePath) || file.relativePath
  return { label, title: isSynthetic ? label : file.relativePath, isDirty: file.isDirty, isPreview: file.isPreview === true }
}

function TabIcon({ item }: { item: PelagoIdeStageTabItem }): React.JSX.Element {
  if (item.kind === 'file') {
    return item.file.mode === 'diff' ? (
      <FileDiff className="size-3.5 shrink-0 text-primary" aria-hidden />
    ) : (
      <FileTypeIcon filePath={item.file.filePath} className="size-3.5 shrink-0" />
    )
  }
  if (item.kind === 'browser') {
    return (
      <BrowserFavicon
        faviconUrl={item.browserTab.faviconUrl}
        loading={item.browserTab.loading && !item.browserTab.loadError && !isBlankBrowserUrl(item.browserTab.url)}
        className="size-3.5 shrink-0"
        fallbackClassName="text-primary"
      />
    )
  }
  return item.row.loading && !item.row.hostAbsent ? (
    <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" aria-hidden />
  ) : (
    <Laptop className="size-3.5 shrink-0 text-primary" aria-hidden />
  )
}

function SortableEditorStageTab({
  item,
  index,
  isSelected,
  isPinned,
  hasOtherClosable,
  hasRightClosable,
  canSplitRight,
  buttonRef,
  onSelect,
  onMakePreviewPermanent,
  onClose,
  onCloseOthers,
  onCloseToRight,
  onTogglePin,
  onSplitRight,
  onKeyDown
}: {
  item: PelagoIdeStageTabItem
  index: number
  isSelected: boolean
  isPinned: boolean
  hasOtherClosable: boolean
  hasRightClosable: boolean
  canSplitRight: boolean
  buttonRef: (node: HTMLButtonElement | null) => void
  onSelect: () => void
  onMakePreviewPermanent: () => void
  onClose: () => void
  onCloseOthers: () => void
  onCloseToRight: () => void
  onTogglePin: () => void
  onSplitRight: () => void
  onKeyDown: (event: React.KeyboardEvent<HTMLButtonElement>) => void
}): React.JSX.Element {
  const t = useTranslate()
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.key })
  const { label, title, isDirty, isPreview } = resolveTabMeta(item, t)

  return (
    <ContextMenu modal={false}>
      <ContextMenuTrigger asChild>
        <div
          ref={setNodeRef}
          style={{ transform: CSS.Translate.toString(transform), transition }}
          data-pelago-ide-file-tab={item.kind === 'file' ? item.file.relativePath : item.key}
          data-pelago-ide-tab-key={item.key}
          data-pelago-nodrag=""
          data-pinned={isPinned ? 'true' : 'false'}
          {...attributes}
          {...listeners}
          onAuxClick={(event) => {
            if (event.button === 1 && !isPinned) {
              event.preventDefault()
              event.stopPropagation()
              onClose()
            }
          }}
          className={cn(
            'group relative flex h-full max-w-52 shrink-0 items-center border-r border-border/70 pr-1.5 transition-colors [-webkit-app-region:no-drag]',
            isSelected
              ? 'bg-background text-foreground before:absolute before:top-0 before:right-0 before:left-0 before:h-0.5 before:bg-primary'
              : 'text-muted-foreground hover:bg-background/50 hover:text-foreground',
            isDragging && 'z-20 opacity-60 shadow-sm'
          )}
        >
          <button
            ref={buttonRef}
            type="button"
            role="tab"
            aria-selected={isSelected}
            tabIndex={isSelected ? 0 : -1}
            data-tab-index={index}
            onClick={onSelect}
            onDoubleClick={() => {
              if (item.kind === 'file' && item.file.isPreview) {
                onMakePreviewPermanent()
              }
            }}
            onKeyDown={onKeyDown}
            className={cn(
              'flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1.5 pl-3 pr-1 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
              isSelected && 'font-medium',
              isPreview && 'italic'
            )}
          >
            <TabIcon item={item} />
            <span className="truncate" title={title}>{label}</span>
            {isDirty ? <span aria-label={t('pelago.ide.unsavedChanges', 'Unsaved changes')} className="size-1.5 shrink-0 rounded-full bg-primary" /> : null}
            {isPinned ? <Pin aria-label={t('pelago.ide.tabs.pinnedBadge', 'Pinned')} className="size-2.5 shrink-0 text-muted-foreground/80 group-hover:hidden" /> : null}
          </button>
          <button
            type="button"
            aria-label={t('pelago.ide.closeFileTab', 'Close {{name}}', { name: label })}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation()
              onClose()
            }}
            className={cn(
              'inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded transition-opacity hover:bg-accent hover:text-accent-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              isPinned ? 'hidden group-hover:inline-flex opacity-70 hover:opacity-100' : isSelected ? 'opacity-70 hover:opacity-100' : 'opacity-0 group-hover:opacity-80'
            )}
          >
            <X className="size-3" aria-hidden />
          </button>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent animation="none" className="min-w-44">
        <ContextMenuItem onSelect={onClose}>
          <X className="size-3.5" aria-hidden />
          <span>{t('pelago.ide.tabs.close', 'Close')}</span>
        </ContextMenuItem>
        <ContextMenuItem disabled={!hasOtherClosable} onSelect={onCloseOthers}>
          <span>{t('pelago.ide.tabs.closeOthers', 'Close Others')}</span>
        </ContextMenuItem>
        <ContextMenuItem disabled={!hasRightClosable} onSelect={onCloseToRight}>
          <span>{t('pelago.ide.tabs.closeToRight', 'Close to the Right')}</span>
        </ContextMenuItem>
        <ContextMenuSeparator />
        {item.kind !== 'client-browser' ? (
          <ContextMenuItem onSelect={onTogglePin}>
            {isPinned ? <PinOff className="size-3.5" aria-hidden /> : <Pin className="size-3.5" aria-hidden />}
            <span>{isPinned ? t('pelago.ide.tabs.unpin', 'Unpin Tab') : t('pelago.ide.tabs.pin', 'Pin Tab')}</span>
          </ContextMenuItem>
        ) : null}
        {canSplitRight && item.kind !== 'client-browser' ? (
          <ContextMenuItem onSelect={onSplitRight}>
            <SplitSquareHorizontal className="size-3.5" aria-hidden />
            <span>{t('pelago.ide.tabs.splitRight', 'Split Right')}</span>
          </ContextMenuItem>
        ) : null}
      </ContextMenuContent>
    </ContextMenu>
  )
}

export function PelagoIdeEditorTabStrip({
  pane,
  worktreeId,
  items,
  activeKey,
  pinnedSet,
  tabBarStyle,
  enableZenWindowDrag,
  newFileOpen = false,
  canSplitActive = false,
  onSelectItem,
  onMakePreviewPermanent,
  onCloseItem,
  onCloseOthers,
  onCloseToRight,
  onTogglePin,
  onSplitRight,
  onReorder,
  onToggleNewFile,
  onSplitActiveRight,
  onCloseSplitPane
}: {
  pane: PelagoIdeSplitPane
  worktreeId: string | null
  items: readonly PelagoIdeStageTabItem[]
  activeKey: string | null
  pinnedSet: ReadonlySet<string>
  tabBarStyle?: React.CSSProperties
  enableZenWindowDrag: boolean
  newFileOpen?: boolean
  canSplitActive?: boolean
  onSelectItem: (item: PelagoIdeStageTabItem) => void
  onMakePreviewPermanent: (fileId: string) => void
  onCloseItem: (item: PelagoIdeStageTabItem) => void
  onCloseOthers: (item: PelagoIdeStageTabItem) => void
  onCloseToRight: (item: PelagoIdeStageTabItem) => void
  onTogglePin: (item: PelagoIdeStageTabItem) => void
  onSplitRight: (item: PelagoIdeStageTabItem) => void
  onReorder: (orderedKeys: string[]) => void
  onToggleNewFile?: () => void
  onSplitActiveRight?: () => void
  onCloseSplitPane?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const tabButtonRefs = useRef<(HTMLButtonElement | null)[]>([])
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }))
  const itemKeys = useMemo(() => items.map((item) => item.key), [items])

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      const { active, over } = event
      if (!over || active.id === over.id) {
        return
      }
      const oldIndex = itemKeys.indexOf(String(active.id))
      const newIndex = itemKeys.indexOf(String(over.id))
      if (oldIndex !== -1 && newIndex !== -1) {
        onReorder(arrayMove(itemKeys, oldIndex, newIndex))
      }
    },
    [itemKeys, onReorder]
  )

  const handleTabKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
      const count = items.length
      if (count === 0) {
        return
      }
      const nextIndex =
        event.key === 'ArrowRight' ? (index + 1) % count
          : event.key === 'ArrowLeft' ? (index - 1 + count) % count
            : event.key === 'Home' ? 0
              : event.key === 'End' ? count - 1
                : -1
      if (nextIndex !== -1) {
        event.preventDefault()
        const target = items[nextIndex]
        if (target) {
          onSelectItem(target)
          tabButtonRefs.current[nextIndex]?.focus()
        }
      }
    },
    [items, onSelectItem]
  )

  return (
    <div
      data-pelago-ide-editor-tabs={pane === 'left' ? '' : 'right'}
      className={cn(
        'flex h-9 min-h-9 shrink-0 items-center justify-between border-b border-border bg-sidebar/55 select-none',
        pane === 'left' && enableZenWindowDrag && '[-webkit-app-region:drag]'
      )}
      style={pane === 'left' ? tabBarStyle : undefined}
    >
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
        <SortableContext items={itemKeys} strategy={horizontalListSortingStrategy}>
          <div role="tablist" aria-label={t('pelago.ide.openFileTabsAria', 'Open code files')} className="scrollbar-none flex h-full min-w-0 flex-1 items-stretch overflow-x-auto">
            {items.map((item, index) => (
              <SortableEditorStageTab
                key={item.key}
                item={item}
                index={index}
                isSelected={activeKey === item.key}
                isPinned={pinnedSet.has(item.key)}
                hasOtherClosable={items.some((cand) => cand.key !== item.key && !pinnedSet.has(cand.key))}
                hasRightClosable={items.slice(index + 1).some((cand) => !pinnedSet.has(cand.key))}
                canSplitRight={pane === 'left' && (item.kind === 'file' || (item.kind === 'browser' && items.length > 1))}
                buttonRef={(node) => {
                  tabButtonRefs.current[index] = node
                }}
                onSelect={() => onSelectItem(item)}
                onMakePreviewPermanent={() => item.kind === 'file' && onMakePreviewPermanent(item.file.id)}
                onClose={() => onCloseItem(item)}
                onCloseOthers={() => onCloseOthers(item)}
                onCloseToRight={() => onCloseToRight(item)}
                onTogglePin={() => onTogglePin(item)}
                onSplitRight={() => onSplitRight(item)}
                onKeyDown={(event) => handleTabKeyDown(event, index)}
              />
            ))}
          </div>
        </SortableContext>
      </DndContext>

      <div data-pelago-nodrag="" className="flex shrink-0 items-center gap-0.5 px-2 [-webkit-app-region:no-drag]">
        {pane === 'left' && onToggleNewFile ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button type="button" size="icon-xs" variant="ghost" aria-label={t('pelago.ide.newFile', 'New file')} aria-expanded={newFileOpen} disabled={!worktreeId} onClick={onToggleNewFile}>
                <FilePlus2 className="size-3.5" aria-hidden />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={4}>{t('pelago.ide.newFile', 'New file')}</TooltipContent>
          </Tooltip>
        ) : null}
        {pane === 'left' && onSplitActiveRight ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button type="button" size="icon-xs" variant="ghost" data-pelago-ide-split-btn="" aria-label={t('pelago.ide.split.splitEditorRight', 'Split Editor Right')} disabled={!worktreeId || !canSplitActive} onClick={onSplitActiveRight}>
                <Columns2 className="size-3.5" aria-hidden />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={4}>{t('pelago.ide.split.splitEditorRight', 'Split Editor Right')}</TooltipContent>
          </Tooltip>
        ) : null}
        {pane === 'right' && onCloseSplitPane ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button type="button" size="icon-xs" variant="ghost" aria-label={t('pelago.ide.split.closeRightPane', 'Close Right Split')} onClick={onCloseSplitPane}>
                <X className="size-3.5" aria-hidden />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="bottom" sideOffset={4}>{t('pelago.ide.split.closeRightPane', 'Close Right Split')}</TooltipContent>
          </Tooltip>
        ) : null}
      </div>
    </div>
  )
}
