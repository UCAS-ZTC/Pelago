// Lazy Zod parameter schemas for Pelago Browser MV3 extension + Mobile Remote Browser RPCs.
import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { isChromeExtensionId } from '../../browser/extensions/browser-extension-url'

const tabIdOrString = () =>
  z.union([z.number().int().positive(), z.string().trim().min(1).max(32)])

export const BrowserMv3StatusParams = lazyZodSchema(() =>
  z.strictObject({
    includeToken: z.boolean().optional()
  })
)

export const BrowserMv3TabsParams = lazyZodSchema(() =>
  z.strictObject({
    session: z.string().trim().min(1).max(128).optional()
  })
)

export const BrowserMv3OpenParams = lazyZodSchema(() =>
  z.strictObject({
    url: z.string().trim().min(1).max(4096),
    session: z.string().trim().min(1).max(128).optional()
  })
)

export const BrowserMv3SnapshotParams = lazyZodSchema(() =>
  z.strictObject({
    tab: tabIdOrString().optional(),
    interactive: z.boolean().optional(),
    ref: z.string().trim().min(1).max(128).optional(),
    maxChars: z.number().int().min(100).max(200_000).optional(),
    session: z.string().trim().min(1).max(128).optional()
  })
)

export const BrowserMv3ClickParams = lazyZodSchema(() =>
  z.strictObject({
    ref: z.string().trim().min(1).max(256),
    tab: tabIdOrString().optional(),
    double: z.boolean().optional(),
    button: z.enum(['left', 'right', 'middle']).optional(),
    session: z.string().trim().min(1).max(128).optional()
  })
)

export const BrowserMv3TypeParams = lazyZodSchema(() =>
  z.strictObject({
    ref: z.string().trim().min(1).max(256),
    text: z.string().max(100_000),
    tab: tabIdOrString().optional(),
    clear: z.boolean().optional(),
    submit: z.boolean().optional(),
    session: z.string().trim().min(1).max(128).optional()
  })
)

export const BrowserMv3ScrollParams = lazyZodSchema(() =>
  z.strictObject({
    direction: z.enum(['down', 'up', 'top', 'bottom']).optional(),
    pixels: z.number().int().min(1).max(20_000).optional(),
    ref: z.string().trim().min(1).max(256).optional(),
    tab: tabIdOrString().optional(),
    session: z.string().trim().min(1).max(128).optional()
  })
)

export const BrowserMv3ScreenshotParams = lazyZodSchema(() =>
  z.strictObject({
    tab: tabIdOrString().optional(),
    format: z.enum(['png', 'jpeg']).optional(),
    fullPage: z.boolean().optional(),
    ref: z.string().trim().min(1).max(256).optional(),
    session: z.string().trim().min(1).max(128).optional()
  })
)

export const BrowserMv3StopParams = lazyZodSchema(() =>
  z.strictObject({
    tabId: z.number().int().positive().optional()
  })
)

export const BrowserMv3AllowExtensionParams = lazyZodSchema(() =>
  z.strictObject({
    extensionId: z.string().trim().refine(isChromeExtensionId, 'Invalid Chrome/Edge extension ID'),
    action: z.enum(['allow', 'revoke']).optional()
  })
)

export const BrowserMv3RotateTokenParams = lazyZodSchema(() => z.strictObject({}))

export const BrowserMv3ResolveTakeoverParams = lazyZodSchema(() =>
  z.strictObject({
    takeoverId: z.string().trim().min(1).max(64),
    decision: z.enum(['approved_once', 'human_completed', 'denied'])
  })
)

export const BrowserMv3RemoteScreencastParams = lazyZodSchema(() =>
  z.strictObject({
    tabId: z.number().int().positive(),
    format: z.enum(['png', 'jpeg']).optional(),
    quality: z.number().int().min(10).max(100).optional(),
    maxWidth: z.number().int().min(160).max(2560).optional(),
    maxHeight: z.number().int().min(160).max(1600).optional()
  })
)

export const BrowserMv3RemoteScreencastStartParams = lazyZodSchema(() =>
  z.strictObject({
    tabId: z.number().int().positive(),
    format: z.enum(['png', 'jpeg']).optional(),
    quality: z.number().int().min(10).max(100).optional(),
    maxWidth: z.number().int().min(160).max(2560).optional(),
    maxHeight: z.number().int().min(160).max(1600).optional()
  })
)

export const BrowserMv3RemoteScreencastStopParams = lazyZodSchema(() =>
  z.strictObject({
    tabId: z.number().int().positive()
  })
)

export const BrowserMv3RemoteInputParams = lazyZodSchema(() =>
  z.discriminatedUnion('kind', [
    z.strictObject({
      tabId: z.number().int().positive(),
      kind: z.literal('click'),
      x: z.number().finite(),
      y: z.number().finite(),
      button: z.enum(['left', 'right', 'middle']).optional(),
      double: z.boolean().optional()
    }),
    z.strictObject({
      tabId: z.number().int().positive(),
      kind: z.literal('move'),
      x: z.number().finite(),
      y: z.number().finite()
    }),
    z.strictObject({
      tabId: z.number().int().positive(),
      kind: z.literal('wheel'),
      x: z.number().finite(),
      y: z.number().finite(),
      deltaX: z.number().finite(),
      deltaY: z.number().finite()
    }),
    z.strictObject({
      tabId: z.number().int().positive(),
      kind: z.literal('key'),
      key: z.string().min(1).max(64)
    }),
    z.strictObject({
      tabId: z.number().int().positive(),
      kind: z.literal('text'),
      text: z.string().max(10_000)
    })
  ])
)
