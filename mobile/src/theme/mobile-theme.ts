import type { TextStyle } from 'react-native'
import { codeFontFamily } from './mobile-code-font'

// Nebula Aura Violet (dark) & Nebula Aura Light palettes synchronized with Pelago desktop tokens.

export type MobileColorScheme = 'light' | 'dark'

const darkColors = Object.freeze({
  // --background, --sidebar, --popover, --border
  bgBase: '#171320',
  bgPanel: '#12101c',
  bgRaised: '#241e35',
  borderSubtle: '#3d3945',
  separator: '#3d3945',
  editorSurface: '#171320',
  sheetSurface: '#1f1a2e',
  sheetGroup: '#241e35',
  groupedPage: '#171320',
  translucentFill: 'rgba(166, 150, 201, 0.28)',
  composerSurface: '#1f1a2e',
  composerBorder: 'rgba(232, 228, 240, 0.14)',
  composerControl: '#241e35',
  floatingCardBorder: 'rgba(232, 228, 240, 0.2)',
  choiceBorder: 'rgba(232, 228, 240, 0.36)',
  choiceSelectedFill: 'rgba(110, 231, 168, 0.1)',
  cardPillFill: '#312a47',
  // >= 3:1 against bgBase, bgPanel, sheetSurface, sheetGroup and bgRaised (WCAG 1.4.11).
  inputBorder: '#8577a6',
  skillToken: '#a78bfa',
  skillTokenSurface: 'rgba(167, 139, 250, 0.2)',
  chatUserSurface: '#241e35',
  chatUserBorder: 'rgba(232, 228, 240, 0.1)',
  chatForegroundStrong: '#e8e4f0',
  chatCanvas: '#171320',
  chatPanel: '#241e35',

  // --foreground, secondary, --muted-foreground (all >= 4.5:1 on every surface)
  textPrimary: '#e8e4f0',
  textSecondary: '#b8acd4',
  textMuted: '#a696c9',

  surfaceBright: '#e8e4f0',
  createActionFill: '#e06baa',
  onCreateActionFill: '#12101c',

  // --primary / --primary-foreground (6.14:1 contrast)
  accentBlue: '#e06baa',
  onAccent: '#12101c',

  statusGreen: '#6ee7a8',
  statusAmber: '#e8dc78',
  statusAmberText: '#e8dc78',
  agentWorking: '#e8dc78',
  agentDone: '#6ee7a8',
  agentQuestion: '#e8a574',
  agentQuestionText: '#f3be96',
  agentQuestionTint: 'rgba(232, 165, 116, 0.14)',
  onAgentQuestion: '#12101c',
  statusRed: '#f07188',
  onStatusRed: '#12101c',
  mergeGreen: '#257a52',
  onMergeGreen: '#ffffff',
  statusPurple: '#a78bfa',
  gitDecorationAdded: '#6ee7a8',
  gitDecorationDeleted: '#f07188',
  gitDecorationModified: '#67cfe9',
  diffAddedBg: 'rgba(110, 231, 168, 0.14)',
  diffDeletedBg: 'rgba(240, 113, 136, 0.14)',
  diffAddedGutter: 'rgba(110, 231, 168, 0.28)',
  diffDeletedGutter: 'rgba(240, 113, 136, 0.28)',
  diffAddedSign: '#6ee7a8',
  diffDeletedSign: '#f07188',
  diffLineNumber: '#a696c9',
  diffFoldBg: 'rgba(103, 207, 233, 0.12)',
  diffFoldGutter: 'rgba(103, 207, 233, 0.24)',
  diffFoldText: '#67cfe9',
  chatDiffAdded: '#9eecc3',
  chatDiffRemoved: '#f49cab',

  // Matches desktop NEBULA_AURA_TOKEN_COLORS.dark (>= 4.5:1 on all dark surfaces)
  syntaxComment: '#a696c9',
  syntaxKeyword: '#e06baa',
  syntaxString: '#e8dc78',
  syntaxNumber: '#e8a574',
  syntaxType: '#67cfe9',
  syntaxFunction: '#6ee7a8',
  syntaxVariable: '#e8a574',
  syntaxMeta: '#a78bfa',
  syntaxTag: '#e06baa',

  terminalBg: '#171320'
})

export type MobilePalette = { readonly [K in keyof typeof darkColors]: string }

const lightColors: MobilePalette = Object.freeze({
  bgBase: '#f2f1f8',
  bgPanel: '#faf9fd',
  bgRaised: '#e7e5f0',
  borderSubtle: '#d7d6dd',
  separator: '#c7c6ce',
  editorSurface: '#f2f1f8',
  sheetSurface: '#e7e5f0',
  sheetGroup: '#faf9fd',
  groupedPage: '#f2f1f8',
  translucentFill: 'rgba(90, 84, 115, 0.14)',
  composerSurface: '#faf9fd',
  composerBorder: 'rgba(46, 45, 58, 0.14)',
  composerControl: '#e7e5f0',
  floatingCardBorder: 'rgba(46, 45, 58, 0.16)',
  choiceBorder: 'rgba(46, 45, 58, 0.44)',
  choiceSelectedFill: 'rgba(61, 154, 110, 0.08)',
  cardPillFill: '#e0dcf0',
  // >= 3:1 against bgBase, bgPanel, sheetSurface, sheetGroup and bgRaised (WCAG 1.4.11).
  inputBorder: '#6d6782',
  skillToken: '#5746b8',
  skillTokenSurface: 'rgba(87, 70, 184, 0.12)',
  chatUserSurface: '#e7e5f0',
  chatUserBorder: 'rgba(46, 45, 58, 0.09)',
  chatForegroundStrong: '#2e2d3a',
  chatCanvas: '#f2f1f8',
  chatPanel: '#faf9fd',

  // --foreground, secondary, --muted-foreground (all >= 4.5:1 on every surface)
  textPrimary: '#2e2d3a',
  textSecondary: '#4b4663',
  textMuted: '#5a5473',

  surfaceBright: '#2e2d3a',
  createActionFill: '#7c3f9e',
  onCreateActionFill: '#ffffff',

  // --primary / --primary-foreground (6.86:1 contrast)
  accentBlue: '#7c3f9e',
  onAccent: '#ffffff',

  statusGreen: '#21744d',
  statusAmber: '#9a8a2e',
  statusAmberText: '#6b5d12',
  agentWorking: '#6b5d12',
  agentDone: '#21744d',
  agentQuestion: '#c07840',
  agentQuestionText: '#93501c',
  agentQuestionTint: 'rgba(192, 120, 64, 0.12)',
  onAgentQuestion: '#12101c',
  statusRed: '#b03045',
  onStatusRed: '#ffffff',
  mergeGreen: '#21744d',
  onMergeGreen: '#ffffff',
  statusPurple: '#7c3f9e',
  gitDecorationAdded: '#21744d',
  gitDecorationDeleted: '#b03045',
  gitDecorationModified: '#146696',
  diffAddedBg: '#dcf5e7',
  diffDeletedBg: '#fce5e8',
  diffAddedGutter: '#b6e8cd',
  diffDeletedGutter: '#f6c4cc',
  diffAddedSign: '#21744d',
  diffDeletedSign: '#b03045',
  diffLineNumber: '#5a5473',
  diffFoldBg: '#e0f1fa',
  diffFoldGutter: 'rgba(20, 102, 150, 0.28)',
  diffFoldText: '#146696',
  chatDiffAdded: '#1e6443',
  chatDiffRemoved: '#9b2c3b',

  // Nebula Aura Light syntax tokens darkened where needed for >= 4.5:1 WCAG AA on all light surfaces
  syntaxComment: '#5a5473',
  syntaxKeyword: '#7c3f9e',
  syntaxString: '#736413',
  syntaxNumber: '#944f1a',
  syntaxType: '#146696',
  syntaxFunction: '#21744d',
  syntaxVariable: '#944f1a',
  syntaxMeta: '#5746b8',
  syntaxTag: '#7c3f9e',

  terminalBg: '#f2f1f8'
})

const palettes: Record<MobileColorScheme, MobilePalette> = { dark: darkColors, light: lightColors }

export function paletteForScheme(scheme: MobileColorScheme): MobilePalette {
  return palettes[scheme]
}

let currentScheme: MobileColorScheme = 'dark'
const schemeListeners = new Set<() => void>()

export function getMobileColorScheme(): MobileColorScheme {
  return currentScheme
}

// For event handlers and effects; render code reads useMobileColors() so React Compiler sees the dependency.
export function getMobilePalette(): MobilePalette {
  return palettes[currentScheme]
}

export function applyMobileColorScheme(scheme: MobileColorScheme): void {
  if (scheme === currentScheme) {
    return
  }
  currentScheme = scheme
  for (const listener of schemeListeners) {
    listener()
  }
}

export function subscribeMobileColorScheme(listener: () => void): () => void {
  schemeListeners.add(listener)
  return () => {
    schemeListeners.delete(listener)
  }
}

export const spacing = {
  /** Between quiet lines that read as one list (item lines in a chat). */
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  xsm: 6,
  lg: 16,
  lgx: 20,
  xl: 24,
  xxl: 32
} as const

// Pages and grouped lists share one left edge: text in a group sits at groupInset + the row's padding.
export const layout = {
  screenInset: spacing.lg,
  groupInset: spacing.lg
} as const

// Three shape types: one radius for what you tap, one for what holds content, and concentric nesting.
export const radii = {
  /** Everything you tap: buttons, icon buttons, text fields, pickers, segmented controls, key caps. */
  control: 12,
  /** Labels and round buttons: badges, chips, status pills, dots, avatars, and the composer's own buttons. */
  pill: 999,
  /** Everything that holds content: cards, groups, sheets, banners, code boxes, multi-line boxes, menus. */
  surface: 16,
  /** Layers floating over content: the composer box and dialogs. */
  floating: 24,
  /** Square icon tiles. */
  tile: 10,
  /** Inline code, check squares and tiny icons. */
  mark: 4
} as const

/** A shape inside another keeps its curve parallel to the parent's: the parent radius minus the gap between them. */
export function concentricRadius(parentRadius: number, inset: number): number {
  return Math.max(radii.mark, parentRadius - inset)
}

// One size, leading and weight per text role; colour stays at the call site. rowTitle's weight comes from the row.
export const type = {
  pageTitle: { fontSize: 24, lineHeight: 30, fontWeight: '700', letterSpacing: -0.3 },
  detailTitle: { fontSize: 18, lineHeight: 24, fontWeight: '600', letterSpacing: -0.2 },
  navTitle: { fontSize: 16, lineHeight: 20, fontWeight: '600' },
  navSubtitle: { fontSize: 12, lineHeight: 16, fontWeight: '400' },
  /** Done takes fontWeight 600. */
  navAction: { fontSize: 16, lineHeight: 20, fontWeight: '400' },
  sectionHeader: { fontSize: 13, lineHeight: 18, fontWeight: '500' },
  rowTitle: { fontSize: 15, lineHeight: 20 },
  rowSubtitle: { fontSize: 13, lineHeight: 18, fontWeight: '400' },
  rowValue: { fontSize: 15, lineHeight: 20, fontWeight: '400' },
  meta: { fontSize: 12, lineHeight: 16, fontWeight: '400', fontVariant: ['tabular-nums'] },
  body: { fontSize: 15, lineHeight: 22, fontWeight: '400' },
  chatBody: { fontSize: 16, lineHeight: 23, fontWeight: '400' },
  chatMeta: { fontSize: 12, lineHeight: 16, fontWeight: '400' },
  /** Chat Markdown headings; `##` is detailTitle. */
  chatHeading1: { fontSize: 20, lineHeight: 26, fontWeight: '600', letterSpacing: -0.2 },
  chatHeading3: { fontSize: 16, lineHeight: 22, fontWeight: '600' },
  /** Who spoke, on a turn's header line; the status beside it is chatMeta. */
  chatAuthor: { fontSize: 13, lineHeight: 18, fontWeight: '600' },
  footnote: { fontSize: 13, lineHeight: 18, fontWeight: '400' },
  badge: { fontSize: 11, lineHeight: 13, fontWeight: '600', letterSpacing: 0.1 },
  tabLabel: { fontSize: 11, lineHeight: 13, fontWeight: '500' },
  button: { fontSize: 15, lineHeight: 20, fontWeight: '600' },
  buttonCompact: { fontSize: 13, lineHeight: 18, fontWeight: '600' },
  /** Placeholders take the same role. */
  field: { fontSize: 16, lineHeight: 22, fontWeight: '400' },
  code: { fontSize: 14, lineHeight: 20, fontFamily: codeFontFamily },
  codeDense: { fontSize: 12, lineHeight: 18, fontFamily: codeFontFamily },
  emptyTitle: { fontSize: 17, lineHeight: 22, fontWeight: '600', letterSpacing: -0.2 },
  emptyBody: { fontSize: 15, lineHeight: 20, fontWeight: '400' }
} as const satisfies Record<string, TextStyle>

/** @deprecated use type.* */
export const typography = {
  titleSize: 18,
  bodySize: 14,
  metaSize: 12,
  monoFamily: codeFontFamily
} as const

// One press and one disabled look for every control; fills on press use colors.translucentFill.
export const feedback = {
  pressedOpacity: 0.7,
  disabledOpacity: 0.4
} as const

/** The pressed look for a button: `style={({ pressed }) => [styles.button, pressed && pressedStyle]}`. */
export const pressedStyle = { opacity: feedback.pressedOpacity } as const
