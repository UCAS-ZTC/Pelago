import React from 'react'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { getAutomationTemplates, type AutomationTemplate } from './automation-templates'

type AutomationTemplateEmptyStateProps = {
  onOpenCreate: (template?: AutomationTemplate) => void
}

export function AutomationTemplateEmptyState({
  onOpenCreate
}: AutomationTemplateEmptyStateProps): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="@container mx-auto w-full max-w-[min(80rem,100%)] px-5 py-6">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="text-sm font-semibold text-foreground">
          {t('auto.components.automations.AutomationsPage.d207ab4c25', 'Start from a template')}
        </div>
        <Button type="button" variant="outline" size="xs" onClick={() => onOpenCreate()}>
          <Plus className="size-3.5" aria-hidden="true" />
          {t('auto.components.automations.AutomationsPage.25060635c6', 'Add new')}
        </Button>
      </div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))] gap-3">
        {getAutomationTemplates().map((template) => (
          <button
            key={template.id}
            type="button"
            onClick={() => onOpenCreate(template)}
            className="flex flex-col gap-1.5 rounded-xl border border-border bg-card p-4 text-left shadow-xs transition-colors hover:border-primary/40 hover:bg-accent/55 hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <div className="text-3xs font-semibold uppercase tracking-wide text-muted-foreground">
              {template.category}
            </div>
            <div className="text-sm font-semibold text-foreground">{template.label}</div>
            <div className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
              {template.description}
            </div>
          </button>
        ))}
      </div>
    </div>
  )
}
