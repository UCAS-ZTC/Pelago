// Shell command precheck fields for 0-Token Quality Gates in SOP Pipelines.
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import type {
  PelagoPipelineGateSpec,
  PelagoPipelineGateStepNode
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'

type ShellGate = Extract<PelagoPipelineGateSpec, { kind: 'shell' }>

export function PelagoPipelineShellGateFields({
  node,
  gate,
  activeTimeoutDraft,
  onTimeoutChange,
  onTimeoutBlur,
  onChange
}: {
  node: PelagoPipelineGateStepNode
  gate: ShellGate
  activeTimeoutDraft: string | null
  onTimeoutChange: (raw: string, min: number, max: number) => void
  onTimeoutBlur: (min: number, max: number) => void
  onChange: (next: PelagoPipelineGateStepNode) => void
}): React.JSX.Element {
  const t = useTranslate()

  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-1 gap-2 @md:grid-cols-2">
        <label className="flex flex-col gap-1">
          <span className="text-3xs text-muted-foreground">
            {t('pelago.pipelines.shellCommandModeLabel', 'Command mode')}
          </span>
          <Select
            value={gate.commandMode ?? 'literal'}
            onValueChange={(val) => {
              const mode = val === 'auto_test' ? 'auto_test' : 'literal'
              onChange({
                ...node,
                gate: {
                  ...gate,
                  commandMode: mode,
                  command:
                    mode === 'auto_test'
                      ? gate.command.trim() || 'auto'
                      : gate.command === 'auto'
                        ? ''
                        : gate.command,
                  ...(mode === 'auto_test'
                    ? { commandOverrideInputKey: gate.commandOverrideInputKey || 'testCommand' }
                    : { commandOverrideInputKey: undefined })
                }
              })
            }}
          >
            <SelectTrigger size="sm" density="compact">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="literal">
                {t('pelago.pipelines.shellModeLiteral', 'Fixed command')}
              </SelectItem>
              <SelectItem value="auto_test">
                {t('pelago.pipelines.shellModeAutoTest', 'Auto-detect project test runner')}
              </SelectItem>
            </SelectContent>
          </Select>
        </label>
        {gate.commandMode === 'auto_test' ? (
          <label className="flex flex-col gap-1">
            <span className="text-3xs text-muted-foreground">
              {t('pelago.pipelines.shellOverrideKeyLabel', 'Run-time override input key')}
            </span>
            <Input
              variant="code"
              density="compact"
              value={gate.commandOverrideInputKey ?? ''}
              placeholder="testCommand"
              onChange={(e) =>
                onChange({
                  ...node,
                  gate: {
                    ...gate,
                    commandOverrideInputKey: e.target.value || undefined
                  }
                })
              }
              onBlur={(e) => {
                const cleaned = e.target.value.trim().replace(/[^A-Za-z0-9_-]/g, '')
                onChange({
                  ...node,
                  gate: {
                    ...gate,
                    commandOverrideInputKey: cleaned || undefined
                  }
                })
              }}
            />
          </label>
        ) : (
          <label className="flex flex-col gap-1">
            <span className="text-3xs text-muted-foreground">
              {t('pelago.pipelines.shellCommandLabel', 'Command')}
            </span>
            <Input
              variant="code"
              density="compact"
              aria-label={t('pelago.pipelines.shellCommandLabel', 'Command')}
              value={gate.command}
              placeholder="pnpm test --run"
              onChange={(e) => onChange({ ...node, gate: { ...gate, command: e.target.value } })}
            />
          </label>
        )}
      </div>
      {gate.commandMode === 'auto_test' ? (
        <p className="text-3xs text-muted-foreground">
          {t(
            'pelago.pipelines.shellAutoTestHint',
            'Detects pytest / unittest / go test / cargo test / npm test / pnpm test / vitest / maven / gradle automatically from the bound workspace, or runs the input override if provided.'
          )}
        </p>
      ) : null}
      <div className="grid grid-cols-1 gap-2 @md:grid-cols-3">
        <label className="flex flex-col gap-1">
          <span className="text-3xs text-muted-foreground">
            {t('pelago.pipelines.shellCwdLabel', 'Working Directory (optional)')}
          </span>
          <Input
            variant="code"
            density="compact"
            value={gate.cwd ?? ''}
            placeholder="packages/app"
            onChange={(e) =>
              onChange({
                ...node,
                gate: { ...gate, cwd: e.target.value.trim() || undefined }
              })
            }
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-3xs text-muted-foreground">
            {t('pelago.pipelines.shellExpectedExitCodeLabel', 'Expected Exit Code (0–255)')}
          </span>
          <Input
            density="compact"
            type="number"
            min={0}
            max={255}
            value={gate.expectedExitCode ?? 0}
            onChange={(e) => {
              const parsed = Math.max(0, Math.min(255, Math.round(Number(e.target.value) || 0)))
              onChange({ ...node, gate: { ...gate, expectedExitCode: parsed } })
            }}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-3xs text-muted-foreground">
            {t('pelago.pipelines.shellTimeoutLabel', 'Timeout (ms)')}
          </span>
          <Input
            density="compact"
            type="number"
            min={500}
            max={120_000}
            step={500}
            value={activeTimeoutDraft ?? gate.timeoutMs ?? ''}
            placeholder="30000"
            onChange={(e) => onTimeoutChange(e.target.value, 500, 120_000)}
            onBlur={() => onTimeoutBlur(500, 120_000)}
          />
        </label>
      </div>
      <label className="flex w-fit cursor-pointer items-center gap-2 text-3xs text-muted-foreground">
        <Switch
          checked={gate.captureJsonStdout === true}
          onCheckedChange={(checked) =>
            onChange({
              ...node,
              gate: { ...gate, captureJsonStdout: checked ? true : undefined }
            })
          }
          aria-label={t(
            'pelago.pipelines.shellCaptureJsonLabel',
            'Read JSON from the command output (later steps can use {{steps.<id>.<field>}})'
          )}
        />
        <span>
          {t(
            'pelago.pipelines.shellCaptureJsonLabel',
            'Read JSON from the command output (later steps can use {{steps.<id>.<field>}})'
          )}
        </span>
      </label>
      {gate.captureJsonStdout ? (
        <p className="min-w-0 break-words [overflow-wrap:anywhere] rounded border border-border/60 bg-muted/25 px-2 py-1 font-mono text-3xs text-muted-foreground">
          {t(
            'pelago.pipelines.shellCaptureJsonExample',
            'Example: node -e "console.log(JSON.stringify({ok:true,count:3}))" -> {{ref}}',
            { ref: `{{steps.${node.id}.count}}` }
          )}
        </p>
      ) : null}
      <p className="text-3xs text-muted-foreground">
        {t(
          'pelago.pipelines.shellGateGovernanceNote',
          'With the default approval method, a workflow that runs a check command needs your approval before it starts. Imported ones are switched off at first.'
        )}
      </p>
    </div>
  )
}
