// Name (+ schedule) | Project | [Host] | Next run | Last run | Actions
const AUTOMATIONS_TABLE_GRID_CLASS =
  'grid grid-cols-[minmax(14rem,1.4fr)_minmax(7rem,0.45fr)_minmax(8rem,0.35fr)_minmax(8rem,0.35fr)_2.5rem]'
const AUTOMATIONS_TABLE_GRID_WITH_HOST_CLASS =
  'grid grid-cols-[minmax(14rem,1.4fr)_minmax(7rem,0.45fr)_minmax(6rem,0.3fr)_minmax(8rem,0.35fr)_minmax(8rem,0.35fr)_2.5rem]'

/** The Host column appears only when the list spans more than one host. */
export function automationsTableGridClass(showHost: boolean): string {
  return showHost ? AUTOMATIONS_TABLE_GRID_WITH_HOST_CLASS : AUTOMATIONS_TABLE_GRID_CLASS
}
