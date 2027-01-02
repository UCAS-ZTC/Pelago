// Texts tell the owner where to click ("Settings → Agents"). Each part has to be a name the screen shows today, so a
// page that moves or is renamed cannot leave a text behind that points nowhere.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Translate } from '@/i18n/use-translate'
import {
  pelagoGroupName,
  pelagoPlaceName,
  pelagoPlacesOfGroup,
  type PelagoPageGroup
} from '@/pelago-shell/pelago-page-places'
import { sanitizePelagoUserText } from '../../../../../shared/i18n/pelago-brand-copy'
import { mergeLocaleCatalogWithOverlay } from '../../../../../shared/i18n/pelago-locale-overlay-apply'
import {
  buildCapabilitySettingsSections,
  buildSetupSettingsSections
} from './settings-navigation-capability-sections'
import { buildInterfaceSettingsSections } from './settings-navigation-interface-sections'
import { buildRemoteSettingsSections } from './settings-navigation-remote-sections'
import { buildWorkflowSettingsSections } from './settings-navigation-workflow-sections'
import type { SettingsNavigationBuildOptions } from './settings-navigation-build-options'

const ROOT = join(__dirname, '../../../../../..')
const LOCALES = ['en', 'zh', 'zh-Hant'] as const
type Locale = (typeof LOCALES)[number]

const SEPARATOR = '(?:\u2192|\u203a|\u00bb|->|(?<=[^-\\s]) > )'

function flatten(node: unknown, prefix = '', out = new Map<string, string>()): Map<string, string> {
  for (const [key, value] of Object.entries(node ?? {})) {
    const path = prefix ? `${prefix}.${key}` : key
    if (typeof value === 'string') {
      out.set(path, value)
    } else {
      flatten(value, path, out)
    }
  }
  return out
}

function catalog(locale: Locale): Map<string, string> {
  const read = (file: string): Record<string, unknown> =>
    JSON.parse(readFileSync(join(ROOT, file), 'utf8'))
  return flatten(
    mergeLocaleCatalogWithOverlay(
      read(`src/renderer/src/i18n/locales/${locale}.json`),
      read(`src/shared/i18n/pelago-${locale}.json`)
    )
  )
}

const ALL_SETTINGS: SettingsNavigationBuildOptions = {
  isMac: true,
  isWindows: true,
  isLocalWindowsHost: true,
  isWindowsTerminalHost: true,
  isWebClient: false,
  botsEnabled: true,
  hostQueuesMessages: true,
  managedBrowserCreationEnabled: true,
  mobileEmulatorCreationEnabled: true,
  showWorkspaceCardLayout: true,
  worktreeCardStyleInSettings: true,
  floatingWorkspaceInSettings: true,
  floatingWorkspaceShortcutsActive: true,
  isDev: true,
  optInOnlyExperiments: {} as SettingsNavigationBuildOptions['optInOnlyExperiments'],
  isLinearConnected: true,
  pelagoCloudCompatEnabled: true,
  repos: [],
  bots: []
}

const ORG = 'src/renderer/src/components/pelago-org'
const DASHBOARD = 'src/renderer/src/components/ztc-dashboard'
const EMPLOYEE = 'src/renderer/src/components/employee-settings'

/** Names of parts inside a page; the source of that page has to use the key. */
const PARTS_OF_PAGES = {
  organization: [
    [`${ORG}/PelagoOrgGovernanceRail.tsx`, 'pelago.org.rail.overview'],
    [`${ORG}/PelagoOrgGovernanceRail.tsx`, 'pelago.org.rail.approvals'],
    [`${ORG}/PelagoOrgGovernanceRail.tsx`, 'pelago.org.rail.finops']
  ],
  briefing: [
    [`${DASHBOARD}/PelagoBriefingDecisionsCardView.tsx`, 'pelago.briefing.decisions.title'],
    [`${DASHBOARD}/PelagoBriefingRecentResultsCardView.tsx`, 'pelago.briefing.results.title'],
    [`${DASHBOARD}/PelagoBriefingSpendCardView.tsx`, 'pelago.briefing.spend.title']
  ],
  employee: [
    [`${EMPLOYEE}/EmployeeSettingsChrome.tsx`, 'pelago.employeeSettings.tabProfile'],
    [`${EMPLOYEE}/EmployeeSettingsChrome.tsx`, 'pelago.employeeSettings.tabPermissions'],
    [`${EMPLOYEE}/EmployeeSettingsChrome.tsx`, 'pelago.employeeSettings.tabRuntime'],
    [`${EMPLOYEE}/EmployeeSettingsChrome.tsx`, 'pelago.employeeSettings.tabTools'],
    [`${EMPLOYEE}/EmployeeSettingsChrome.tsx`, 'pelago.employeeSettings.tabMemory'],
    [`${EMPLOYEE}/EmployeeSettingsChrome.tsx`, 'pelago.employeeSettings.tabSchedule']
  ]
} as const

const SETTINGS_PROJECTS = [
  'src/renderer/src/components/settings/navigation/SettingsSidebar.tsx',
  'auto.components.settings.SettingsSidebar.5c9669ff9c'
] as const

/** The English word beside a key in the source of its page. */
function englishOf([source, key]: readonly [string, string]): string | null {
  const code = readFileSync(join(ROOT, source), 'utf8')
  return new RegExp(`'${key.replaceAll('.', '\\.')}',\\s*'([^']+)'`).exec(code)?.[1] ?? null
}

type Places = { roots: Map<string, ReadonlySet<string>>; pages: Map<string, ReadonlySet<string>> }

function placesOf(words: ReadonlyMap<string, string>): Places {
  const t: Translate = (key, fallback) => words.get(key) ?? String(fallback)
  const settings = [
    ...buildSetupSettingsSections(ALL_SETTINGS, t),
    ...buildCapabilitySettingsSections(ALL_SETTINGS, t),
    ...buildWorkflowSettingsSections(ALL_SETTINGS, [], t),
    ...buildInterfaceSettingsSections(ALL_SETTINGS, t),
    ...buildRemoteSettingsSections(ALL_SETTINGS, { title: '' }, t)
  ].map(({ title }) => title)
  const page = (group: PelagoPageGroup): [string, ReadonlySet<string>] => [
    pelagoGroupName(group, t),
    new Set(
      pelagoPlacesOfGroup(group, {
        isWebClient: false,
        cloudCompatEnabled: true,
        pluginSystemEnabled: true
      }).map((place) => pelagoPlaceName(place, t))
    )
  ]
  const parts = (page: keyof typeof PARTS_OF_PAGES) =>
    new Set(PARTS_OF_PAGES[page].map((part) => words.get(part[1]) ?? englishOf(part) ?? ''))
  return {
    roots: new Map([
      [t('pelago.nav.settings', 'Settings'), new Set([
          ...settings,
          t('settings.bots.title', 'Bots'),
          words.get(SETTINGS_PROJECTS[1]) ?? englishOf(SETTINGS_PROJECTS) ?? ''
        ])],
      [t('pelago.nav.organization', 'Organization'), parts('organization')],
      page('policies'),
      page('automations'),
      page('models-tools'),
      [t('pelago.nav.briefing', 'Briefing'), parts('briefing')],
      [t('pelago.desk.openSettings', 'Employee settings'), parts('employee')]
    ]),
    pages: new Map()
  }
}

/** Paths through other programs, menus that are no page, and arrows that mean a change or the next step. */
const ELSEWHERE: readonly RegExp[] = [
  /System Settings|Privacy & Security|\u7cfb\u7edf\u8bbe\u7f6e|\u7cfb\u7d71\u8a2d\u5b9a|\u9690\u79c1\u4e0e\u5b89\u5168|\u96b1\u79c1\u6b0a\u8207\u5b89\u5168/,
  /MiniMax|DevTools|opencode\.ai|Cookie|Xcode|Developer settings|Security & Access|API controls|OAuth client ID/,
  /\u5b89\u5168\u548c\u8bbf\u95ee|\u5b89\u5168\u548c\u5b58\u53d6|API \u63a7(?:\u4ef6|\u5236\u9805)/,
  /^(?:IDE|2\.0|Chat|\u804a\u5929) > |(?:type|\u8f93\u5165|\u8f38\u5165) > /,
  /Workspace options|\u5de5\u4f5c\u533a\u9009\u9879|\u5de5\u4f5c\u5340\u9078\u9805|Add remote host|\u6dfb\u52a0\u8fdc\u7a0b\u4e3b\u673a|\u65b0\u589e\u9060\u7aef\u4e3b\u6a5f|Explore (?:Orca|Pelago)|\u63a2\u7d22 (?:Orca|Pelago)|Show Status Bar/,
  /Windows Settings|Projects > Sessions|^(?:.*)Before > |CNY > USD|Terminal > Claude/
]

/** Texts whose arrows show steps of a workflow, or something before and after. */
const NO_PATHS = /Flow(?:V2)?$|\.flow$|diffLabel$|DiffHeading$|CostCompare$|currencyCnyToUsd$|feature\.wall/

function pathsIn(text: string): string[][] {
  const plain = text
    .replace(/<\/?\w+>/g, '')
    .replace(new RegExp(`["\u201d\u300d\u300f]\\s*(${SEPARATOR})\\s*["\u201c\u300c\u300e]`, 'g'), ' $1 ')
  return plain
    .split(/[,;:!?()"\n\uff0c\u3002\uff1b\uff1a\u3001\uff01\uff1f\uff08\uff09\u201c\u201d\u300c\u300d\u300e\u300f]|\. /)
    .map((clause) => clause.split(new RegExp(`\\s*${SEPARATOR}\\s*`)).map((part) => part.trim().replace(/[.*]+$/, '')))
    .filter(
      (parts) =>
        parts.length > 1 &&
        // Code, placeholders and single signs are no names.
        parts.every((part) => /[A-Za-z\u4e00-\u9fff]/.test(part) && !/[{}<>|=`$\\*]/.test(part)) &&
        // "Settings → Agents", not "before → after".
        (/[\u4e00-\u9fff]/.test(parts.join('')) ||
          (/(?:^|\s)[A-Z][\w&-]*$/.test(parts[0] ?? '') && /^[A-Z]/.test(parts[1] ?? ''))) &&
        !ELSEWHERE.some((other) => other.test(parts.join(' > ')))
    )
}

function wrongPart(path: readonly string[], places: Places, labels: ReadonlySet<string>): string | null {
  const [first = '', ...rest] = path
  const root = [...places.roots.keys()]
    .filter((name) => first.endsWith(name))
    .toSorted((a, b) => b.length - a.length)[0]
  if (!root) {
    return first
  }
  let inside: ReadonlySet<string> | undefined = places.roots.get(root)
  for (const [index, part] of rest.entries()) {
    const names: ReadonlySet<string> = inside ?? labels
    const last = index === rest.length - 1
    const name = names.has(part)
      ? part
      : last
        ? [...names].filter((entry) => entry.length > 1 && part.startsWith(entry)).toSorted((a, b) => b.length - a.length)[0]
        : undefined
    if (!name) {
      return part
    }
    inside = places.pages.get(name)
  }
  return null
}

const WORDS = new Map(LOCALES.map((locale) => [locale, catalog(locale)]))
const ENGLISH_BASE = [
  ...flatten(
    JSON.parse(readFileSync(join(ROOT, 'src/renderer/src/i18n/locales/en.json'), 'utf8'))
  ).values()
].map((text) => sanitizePelagoUserText(text))

/** English texts with a place in the catalog are checked there, as the screen shows them. */
function isInCatalog(text: string): boolean {
  const plain = sanitizePelagoUserText(text.replaceAll("\\'", "'"))
  return [...WORDS.get('en')!.values(), ...ENGLISH_BASE].some((entry) => entry.includes(plain))
}

function sourceTexts(): { where: string; text: string }[] {
  const out = execFileSync(
    'git',
    ['grep', '-nIE', '\u2192|\u203a|->|[A-Za-z] > [A-Z]|\\\\u(2192|203a)', '--', 'src/main/**/*.ts', 'src/shared/**/*.ts', 'src/cli/**/*.ts', 'src/renderer/src/**/*.ts', 'src/renderer/src/**/*.tsx'],
    { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
  )
  return out.split('\n').flatMap((line) => {
    const [file = '', number = '', ...code] = line.split(':')
    const text = code.join(':')
    if (/\.test(?:-|\.)|\.fixture\.|release-notes/.test(file) || /^\s*(?:\/\/|\*|\/\*|\{\/\*)/.test(text)) {
      return []
    }
    return [...text.matchAll(/'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)].map((match) => ({
      where: `${file}:${number}`,
      text: (match[1] ?? match[2] ?? match[3] ?? '').replace(/\\u([0-9a-f]{4})/gi, (_all, code: string) =>
        String.fromCharCode(Number.parseInt(code, 16))
      )
    }))
  })
}

// What pages were called before; "Shared Brain", "company rules" and the lists of tools that are one list now.
const FORMER =
  /\u5171\u4eab\u5927[\u8111\u8166]|\u516c\u53f8\u7ea6\u5b9a|\u516c\u53f8\u7d04\u5b9a|\u5de5\u5177(?:\u4e0e\u96c6\u6210|\u8207\u6574\u5408)|\u5de5\u5177\u548c(?:\u5bc6\u94a5|\u91d1\u9470)|(?:\u8fde|\u9023)\u63a5\u7684\u5de5\u5177|\u5171\u4eab\u4e2d\u5fc3|\u6280\u80fd(?:\u5e93|\u5eab)|Shared (?:Brain|Hub)|[Cc]ompany [Rr]ules|Tools and keys|Connected [Tt]ools|Online Services/

describe('former names of pages', () => {
  it.each(LOCALES)('stand in no text that is shown (%s catalog)', (locale) => {
    const left = [...WORDS.get(locale)!].filter(
      ([key, text]) => FORMER.test(text) && !key.startsWith('pelago.page.former.')
    )
    expect(left).toEqual([])
  })

  it('stand in no text in the code, except where the searches keep them', () => {
    const out = execFileSync(
      'git',
      ['grep', '-nIE', "Shared Brain|Shared Hub|Company [Rr]ules|Tools and keys|Connected [Tt]ools|Online Services", '--', 'src/main/**/*.ts', 'src/shared/**/*.ts', 'src/cli/**/*.ts', 'src/renderer/src/**/*.ts', 'src/renderer/src/**/*.tsx'],
      { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
    )
    const left = out.split('\n').filter((line) => {
      const text = line.split(':').slice(2).join(':')
      return (
        text !== '' &&
        !/\.test(?:-|\.)|\.fixture\.|release-notes|pelago-former-names/.test(line.split(':')[0]!) &&
        !/^\s*(?:\/\/|\*|\/\*|\{\/\*)/.test(text) &&
        !text.includes('pelago.page.former.')
      )
    })
    expect(left).toEqual([])
  })
})

describe('paths in texts', () => {
  it('uses names of parts that their page shows', () => {
    const parts = [...Object.values(PARTS_OF_PAGES).flat(), SETTINGS_PROJECTS]
    expect(parts.filter((part) => englishOf(part) === null)).toEqual([])
  })

  it.each(LOCALES)('points to places that exist (%s catalog)', (locale) => {
    const words = WORDS.get(locale)!
    const places = placesOf(words)
    const labels = new Set(words.values())
    const wrong = [...words].flatMap(([key, text]) =>
      (NO_PATHS.test(key) ? [] : pathsIn(text))
        .flatMap((path) => {
          const part = wrongPart(path, places, labels)
          return part === null ? [] : [`${key}: ${path.join(' > ')}  [${part}]`]
        })
    )
    expect(wrong).toEqual([])
  })

  it('points to places that exist (texts in the code)', () => {
    const all = LOCALES.map((locale) => {
      const words = WORDS.get(locale)!
      return { places: placesOf(words), labels: new Set(words.values()) }
    })
    const wrong = sourceTexts().flatMap(({ where, text }) =>
      pathsIn(text).flatMap((path) =>
        all.some(({ places, labels }) => wrongPart(path, places, labels) === null) ||
        isInCatalog(text)
          ? []
          : [`${where}: ${path.join(' > ')}`]
      )
    )
    expect(wrong).toEqual([])
  })
})
