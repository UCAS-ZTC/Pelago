// The tools of the owner's own that a step may use: name, what for, and each thing it may do with it.
import { Badge } from '@/components/ui/badge'
import { useTranslate } from '@/i18n/use-translate'
import type { PelagoWorkflowOwnTool } from '../../../../shared/ztc-bots/pelago-workflow-plan'
import { OWN_TOOL_ICONS } from './pelago-workflow-own-tools'

export function PelagoWorkflowOwnToolList({
  tools
}: {
  tools: readonly PelagoWorkflowOwnTool[]
}): React.JSX.Element {
  const t = useTranslate()
  const title = t('pelago.workflows.plan.ownTools', 'Your own tools')
  return (
    <section
      aria-label={title}
      data-workflow-own-tools=""
      className="min-w-0 space-y-1.5 rounded-lg border border-border bg-muted/30 px-2.5 py-2 text-xs"
    >
      <h5 className="text-2xs font-medium text-muted-foreground">{title}</h5>
      {tools.map((tool) => {
        const Icon = OWN_TOOL_ICONS[tool.kind]
        return (
          <div key={`${tool.kind}:${tool.name}`} className="flex min-w-0 items-start gap-1.5">
            <Icon className="mt-0.5 size-3 shrink-0 text-primary" aria-hidden />
            <div className="min-w-0 flex-1 space-y-0.5 [overflow-wrap:anywhere]">
              <p className="text-foreground">
                <span className="font-medium">{tool.name}</span>
                {tool.purpose ? <span>: {tool.purpose}</span> : null}
              </p>
              {tool.operations.length > 0 ? (
                <ul className="space-y-0.5 text-2xs text-muted-foreground">
                  {tool.operations.map((operation) => (
                    <li
                      key={operation.name}
                      title={operation.name}
                      className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5"
                    >
                      <span className="min-w-0">{operation.does || operation.name}</span>
                      {operation.changesThings ? (
                        <Badge variant="warning">
                          {t('pelago.workflows.plan.changesThings', 'Changes or sends something')}
                        </Badge>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          </div>
        )
      })}
    </section>
  )
}
