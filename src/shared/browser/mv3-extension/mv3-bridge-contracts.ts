export type Mv3SensitiveActionCategory = 'captcha' | 'password' | 'payment' | 'otp'

export type Mv3TakeoverDecision = 'approved_once' | 'human_completed' | 'denied'

export type Mv3SensitiveActionTakeover = {
  id: string
  category: Mv3SensitiveActionCategory
  reason: string
  action: 'click' | 'type' | 'submit'
  tabId: number
  ref?: string
  url: string
  createdAt: number
  status: 'pending' | Mv3TakeoverDecision
  resolvedAt?: number
}

export type Mv3TargetInspection = {
  tabId: number
  url?: string
  title?: string
  ref?: string
  role?: string
  elementName?: string
  tagName?: string
  inputType?: string
  autocomplete?: string
  name?: string
  id?: string
  ariaLabel?: string
  placeholder?: string
  text?: string
  formAction?: string
  iframeHints?: readonly string[]
  pageSnippet?: string
}

export type Mv3PelagoTabGroupSummary = {
  id: number
  title: string
  color: string
  windowId: number
  tabCount: number
}

export type Mv3BrowserTabInfo = {
  id: number
  url: string
  title: string
  active: boolean
  windowId: number
  index: number
  groupId: number
  groupTitle: string | null
  attached: boolean
  pelagoOwned: boolean
  isSessionTab?: boolean
}

export type Mv3BridgeStatus = {
  running: boolean
  port: number | null
  connected: boolean
  stoppedByUser: boolean
  extensionId: string | null
  extensionVersion: string | null
  browserUserAgent: string | null
  allowedExtensionIds: string[]
  pairingTokenPreview: string
  pairingToken?: string
  attachedTabs: number[]
  pelagoGroups: Mv3PelagoTabGroupSummary[]
  pendingTakeovers: Mv3SensitiveActionTakeover[]
  extensionInstallPath: string
}

export type Mv3RemoteScreencastFrame = {
  tabId: number
  data: string
  metadata: Record<string, unknown>
}

export type Mv3RemoteInputEvent =
  | { kind: 'click'; x: number; y: number; button?: 'left' | 'right' | 'middle'; double?: boolean }
  | { kind: 'move'; x: number; y: number }
  | { kind: 'wheel'; x: number; y: number; deltaX: number; deltaY: number }
  | { kind: 'key'; key: string }
  | { kind: 'text'; text: string }
