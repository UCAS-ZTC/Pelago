// Shared inline Step ID editor (draft-committed to preserve focus) & depth-aware Add Child Node menu.
import { useEffect, useRef, useState } from 'react'
import {
  Check,
  Copy,
  GitBranch,
  GitFork,
  Globe,
  Layers,
  ListOrdered,
  Plus,
  RefreshCw,
  ShieldCheck,
  User
} from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import {
  PELAGO_MAX_AST_NESTING,
  type PelagoPipelineNode
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  createComposerTopLevelNode,
  nextPelagoNodeId,
  type ComposerTopLevelNodeKind
} from './pelago-pipeline-step-helpers'

const VALID_NODE_ID_RE = /^[a-z0-9][a-z0-9._:-]{0,63}$/i
const FORBIDDEN_IDS = new Set(['__proto__', 'constructor', 'prototype'])

function isValidNodeIdFormat(candidate: string): boolean {
  return (
    VALID_NODE_ID_RE.test(candidate) &&
    !FORBIDDEN_IDS.has(candidate) &&
    !(candidate in Object.prototype)
  )
}

export function PelagoPipelineNodeIdEditor({
  nodeId,
  allNodeIds,
  onRename
}: {
  nodeId: string
  allNodeIds?: ReadonlySet<string>
  onRename: (nextId: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [draft, setDraft] = useState(nodeId)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const mountedRef = useRef(true)

  useEffect(() => {
    setDraft(nodeId)
    setError(null)
  }, [nodeId])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current)
      }
    }
  }, [])

  const commit = (revertOnInvalid = false) => {
    const trimmed = draft.trim()
    if (!trimmed || trimmed === nodeId) {
      setDraft(nodeId)
      setError(null)
      return
    }
    if (!isValidNodeIdFormat(trimmed)) {
      const msg = t(
        'pelago.pipelines.nodeIdInvalid',
        'ID must start with a letter/digit (a-z, 0-9, ._:-).'
      )
      setError(msg)
      if (revertOnInvalid) {
        setDraft(nodeId)
        toast.error(msg)
      }
      return
    }
    if (allNodeIds?.has(trimmed)) {
      const msg = t('pelago.pipelines.nodeIdDuplicate', 'Duplicate step ID in this workflow.')
      setError(msg)
      if (revertOnInvalid) {
        setDraft(nodeId)
        toast.error(msg)
      }
      return
    }
    setError(null)
    onRename(trimmed)
  }

  const refSnippet = `{{steps.${nodeId}}}`
  const handleCopyRef = () => {
    const write = async () => {
      if (window.api?.ui?.writeClipboardText) {
        await window.api.ui.writeClipboardText(refSnippet)
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(refSnippet)
      } else {
        throw new Error('Clipboard unavailable')
      }
    }
    void write().then(
      () => {
        if (!mountedRef.current) {
          return
        }
        setCopied(true)
        toast.success(t('pelago.pipelines.refCopied', 'Copied {{ref}}', { ref: refSnippet }))
        if (copyTimerRef.current !== null) {
          clearTimeout(copyTimerRef.current)
        }
        copyTimerRef.current = setTimeout(() => {
          if (mountedRef.current) {
            setCopied(false)
          }
        }, 1200)
      },
      () => toast.error(t('pelago.pipelines.copyFailed', 'Could not copy output.'))
    )
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-1.5">
        <label className="flex min-w-0 items-center gap-1 text-3xs text-muted-foreground">
          <span className="shrink-0 font-medium">{t('pelago.pipelines.nodeIdLabel', 'Number for references:')}</span>
          <Input
            variant="code"
            density="compact"
            className="h-6 w-36 max-w-full"
            aria-label={t('pelago.pipelines.nodeIdLabel', 'Number for references:')}
            value={draft}
            placeholder={t('pelago.pipelines.nodeIdPlaceholder', 'e.g. fetch_metrics')}
            onChange={(e) => {
              setDraft(e.target.value)
              if (error) {
                setError(null)
              }
            }}
            onBlur={() => commit(true)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                commit(false)
              } else if (e.key === 'Escape') {
                setDraft(nodeId)
                setError(null)
              }
            }}
          />
        </label>
        <button
          type="button"
          onClick={handleCopyRef}
          title={t('pelago.pipelines.copyStepRefTip', 'Copy downstream template reference')}
          className="inline-flex max-w-full cursor-pointer items-center gap-1 rounded border border-border/70 bg-muted/30 px-1.5 py-0.5 font-mono text-3xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          {copied ? (
            <Check className="size-2.5 shrink-0 text-status-success" aria-hidden />
          ) : (
            <Copy className="size-2.5 shrink-0" aria-hidden />
          )}
          <span className="truncate">{refSnippet}</span>
        </button>
      </div>
      {error ? (
        <p role="alert" className="text-3xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  )
}

const LEAF_CHOICES: readonly {
  kind: ComposerTopLevelNodeKind
  icon: typeof User
  labelKey: string
  fallback: string
}[] = [
  { kind: 'agent_step', icon: User, labelKey: 'pelago.pipelines.addAgentStep', fallback: 'A step for an employee' },
  { kind: 'gate_step', icon: ShieldCheck, labelKey: 'pelago.pipelines.addGate', fallback: 'Check' },
  { kind: 'subpipeline', icon: Layers, labelKey: 'pelago.pipelines.addSubpipeline', fallback: 'Another workflow' },
  { kind: 'remote_agent_step', icon: Globe, labelKey: 'pelago.pipelines.addRemoteStep', fallback: 'Ask another team' }
]

const COMPOSITE_CHOICES: readonly {
  kind: ComposerTopLevelNodeKind
  icon: typeof GitFork
  labelKey: string
  fallback: string
}[] = [
  { kind: 'parallel', icon: GitFork, labelKey: 'pelago.pipelines.addParallel', fallback: 'Several at the same time' },
  { kind: 'branch', icon: GitBranch, labelKey: 'pelago.pipelines.addBranchNode', fallback: 'Different steps by condition' },
  { kind: 'loop', icon: RefreshCw, labelKey: 'pelago.pipelines.addLoop', fallback: 'Repeat until it passes a check' },
  { kind: 'sequence', icon: ListOrdered, labelKey: 'pelago.pipelines.addSequence', fallback: 'A group of steps' }
]

export function PelagoPipelineAddChildMenu({
  depth,
  nextIndex,
  insideLoop = false,
  label,
  variant = 'outline',
  onAdd
}: {
  depth: number
  nextIndex: number
  insideLoop?: boolean
  label?: string
  variant?: 'outline' | 'ghost'
  onAdd: (node: PelagoPipelineNode) => void
}): React.JSX.Element {
  const t = useTranslate()
  // Composite containers create at least 1 child step at depth + 1, so require depth + 2 <= MAX_NESTING.
  const canAddLeaf = depth < PELAGO_MAX_AST_NESTING
  const canAddComposite = depth + 1 < PELAGO_MAX_AST_NESTING

  const buildChild = (kind: ComposerTopLevelNodeKind): PelagoPipelineNode => {
    if (kind === 'gate_step' && insideLoop) {
      return {
        id: nextPelagoNodeId('gate'),
        kind: 'gate_step',
        title: t('pelago.pipelines.addGate', 'Check'),
        gate: { kind: 'json_path', condition: { path: 'prev.ok', op: '=', value: true } },
        onFail: 'loop_continue'
      }
    }
    return createComposerTopLevelNode(kind, nextIndex, t)
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="xs" variant={variant} disabled={!canAddLeaf}>
          <Plus className="size-3" aria-hidden />
          {label ?? t('pelago.pipelines.addChildNode', 'Add a step…')}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-52">
        <DropdownMenuLabel variant="title">
          {t('pelago.pipelines.nodeGroupSteps', 'Steps and checks')}
        </DropdownMenuLabel>
        {LEAF_CHOICES.map(({ kind, icon: Icon, labelKey, fallback }) => (
          <DropdownMenuItem key={kind} onSelect={() => onAdd(buildChild(kind))}>
            <Icon className="size-3.5 text-muted-foreground" aria-hidden />
            <span>{t(labelKey, fallback)}</span>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuLabel variant="title">
          {canAddComposite
            ? t('pelago.pipelines.nodeGroupComposite', 'Arrange steps')
            : t('pelago.pipelines.maxNestingReached', 'No deeper level is possible')}
        </DropdownMenuLabel>
        {COMPOSITE_CHOICES.map(({ kind, icon: Icon, labelKey, fallback }) => (
          <DropdownMenuItem
            key={kind}
            disabled={!canAddComposite}
            onSelect={() => onAdd(buildChild(kind))}
          >
            <Icon className="size-3.5 text-muted-foreground" aria-hidden />
            <span>{t(labelKey, fallback)}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
