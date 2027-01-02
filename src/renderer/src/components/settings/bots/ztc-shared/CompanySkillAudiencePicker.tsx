// Whom a company skill is for: one quiet line on its card, opening to the company, its departments and employees.
import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { toast } from 'sonner'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import {
  audienceOfSkill,
  type SkillAudience
} from '../../../../../../shared/ztc-bots/pelago-skill-audience'
import type { ZtcSharedBotDefaults } from '../../../../../../shared/ztc-bots/ztc-shared-defaults-schema'
import type { CompanyPeople } from './use-company-people'
import { saveZtcSharedDefaults, type ZtcSharedRuntimeTarget } from './ztc-shared-bot-client'

type Chosen = Pick<SkillAudience, 'departmentIds' | 'employeeIds'>
const WHOLE_COMPANY: Chosen = { departmentIds: [], employeeIds: [] }

const toggled = (ids: readonly string[], id: string): string[] =>
  ids.includes(id) ? ids.filter((entry) => entry !== id) : [...ids, id]
const sameIds = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((id) => b.includes(id))

export function CompanySkillAudiencePicker({
  skill,
  name,
  audiences,
  people,
  target,
  disabled,
  onUpdated
}: {
  /** The name of the skill's folder. */
  skill: string
  name: string
  audiences: readonly SkillAudience[]
  /** Null until they are read. */
  people: CompanyPeople | null
  target?: ZtcSharedRuntimeTarget
  disabled: boolean
  onUpdated: (next: ZtcSharedBotDefaults) => void
}): React.JSX.Element {
  const t = useTranslate()
  // Kept while the menu is open and saved when it closes, so that several choices are one change.
  const [draft, setDraft] = useState<Chosen | null>(null)
  // What is being saved: shown at once, and dropped again when saving fails.
  const [pending, setPending] = useState<Chosen | null>(null)
  const saved = audienceOfSkill(audiences, skill)
  // Somebody who is gone cannot be unticked, so a choice made here starts without them.
  const known: Chosen = {
    departmentIds: (saved?.departmentIds ?? []).filter((id) =>
      people?.departments.some((dept) => dept.id === id)
    ),
    employeeIds: (saved?.employeeIds ?? []).filter((id) =>
      people?.employees.some((employee) => employee.id === id)
    )
  }
  const chosen = draft ?? pending
  const shown = chosen ?? known
  const isWholeCompany =
    shown.departmentIds.length + shown.employeeIds.length === 0 && (chosen !== null || saved === null)
  const names = people
    ? [
        ...people.departments.filter(({ id }) => shown.departmentIds.includes(id)),
        ...people.employees.filter(({ id }) => shown.employeeIds.includes(id))
      ].map((entry) => entry.name)
    : []
  const who = isWholeCompany
    ? t('pelago.skills.audience.wholeCompany', 'Whole company')
    : people === null
      ? '\u2026'
      : names.join(', ') ||
        t('pelago.skills.audience.nobody', 'Nobody (the department or employee no longer exists)')

  const save = async (next: Chosen): Promise<void> => {
    setPending(next)
    try {
      const result = await saveZtcSharedDefaults({ skillAudiences: [{ skill, ...next }] }, target)
      onUpdated(result.defaults)
      toast.success(
        t('pelago.skills.audience.saved', 'Saved. It applies from each employee\u2019s next reply.')
      )
    } catch (error: unknown) {
      toast.error(
        error instanceof Error
          ? error.message
          : t('pelago.skills.audience.saveFailed', 'Could not save whom the skill is for')
      )
    }
    setPending(null)
  }

  const onOpenChange = (open: boolean): void => {
    setDraft(open ? known : null)
    if (
      !open &&
      draft &&
      !(sameIds(draft.departmentIds, known.departmentIds) && sameIds(draft.employeeIds, known.employeeIds))
    ) {
      void save(draft)
    }
  }
  const keepOpen = (event: Event): void => event.preventDefault()

  return (
    <DropdownMenu open={draft !== null} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          disabled={disabled || pending !== null || people === null}
          data-company-skill-audience={skill}
          aria-label={t('pelago.skills.audience.aria', 'Whom the skill {{name}} is for: {{who}}', {
            name,
            who
          })}
          className="mt-auto inline-flex max-w-full cursor-pointer items-center gap-1 self-start rounded-sm pt-0.5 text-2xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default"
        >
          <span className="truncate">
            {t('pelago.skills.audience.for', 'For: {{who}}', { who })}
          </span>
          <ChevronDown className="size-3 shrink-0" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" density="compact" className="max-h-80 max-w-72">
        <DropdownMenuCheckboxItem
          checked={isWholeCompany}
          onSelect={keepOpen}
          onCheckedChange={() => setDraft(WHOLE_COMPANY)}
        >
          {t('pelago.skills.audience.wholeCompany', 'Whole company')}
        </DropdownMenuCheckboxItem>
        {people && people.departments.length > 0 ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>
              {t('pelago.skills.audience.departments', 'Departments, with those below them')}
            </DropdownMenuLabel>
            {people.departments.map((dept) => (
              <DropdownMenuCheckboxItem
                key={dept.id}
                checked={shown.departmentIds.includes(dept.id)}
                onSelect={keepOpen}
                onCheckedChange={() =>
                  setDraft({ ...shown, departmentIds: toggled(shown.departmentIds, dept.id) })
                }
              >
                <span className="truncate">{dept.name}</span>
              </DropdownMenuCheckboxItem>
            ))}
          </>
        ) : null}
        {people && people.employees.length > 0 ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>{t('pelago.skills.audience.employees', 'Employees')}</DropdownMenuLabel>
            {people.employees.map((employee) => (
              <DropdownMenuCheckboxItem
                key={employee.id}
                checked={shown.employeeIds.includes(employee.id)}
                onSelect={keepOpen}
                onCheckedChange={() =>
                  setDraft({ ...shown, employeeIds: toggled(shown.employeeIds, employee.id) })
                }
              >
                <span className="truncate">{employee.name}</span>
              </DropdownMenuCheckboxItem>
            ))}
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
