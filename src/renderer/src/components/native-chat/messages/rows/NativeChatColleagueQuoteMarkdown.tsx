// Safe, inert markdown renderer for quoted colleague replies.
// Blocks ALL network image fetches, remote links, bare URLs, embedded video/audio/iframes,
// inline styles, carousels, and mermaid renders. Only verified local deliverable image files
// load through the existing safe local image loader when a local runtime owner is present.
import { memo, useContext } from 'react'
import CommentMarkdown, {
  type CommentMarkdownExtension
} from '@/components/comment-markdown/CommentMarkdown'
import { CommentMarkdownCarouselImageContext } from '@/components/comment-markdown/comment-markdown-code-renderers'
import { useTranslate } from '@/i18n/use-translate'
import { filePreviewForPath } from '../../../../../../shared/file-preview/file-preview-kind'
import {
  createNativeChatFileHref,
  routeNativeChatHref
} from '../../../../../../shared/native-chat/file-access/native-chat-href-routing'
import { NativeChatPlainCodeBlock } from '../../markdown/code/NativeChatCodeBlock'
import { resolveNativeChatFileLink } from '../../links/actions/native-chat-file-link'
import { NativeChatDeferredMarkdownImage } from '../../media/images/NativeChatDeferredMarkdownImage'
import {
  NativeChatMarkdownImageOwnerContext,
  nativeChatImageFileLinkContext
} from '../../media/images/native-chat-markdown-image-owner'

const NETWORK_PATH_PATTERN = /^[\\/]{2}/
const BLOCKED_IMAGE_SCHEME_RE =
  /^(?:https?|data|blob|javascript|mailto|geo|maps|ftp|ws|wss|orca-jira-image):/i

type MarkdownNode = {
  type: string
  url?: string
  identifier?: string
  title?: string | null
  children?: MarkdownNode[]
}

/** Rewrites ONLY local image file destinations (`file:` or Windows drive paths) into internal
 *  literal file hrefs so `rehype-sanitize` preserves them for `QuoteSafeImage` without turning links into images. */
function localQuoteImageRewrite(url: string | undefined): string | null {
  if (!url) {
    return null
  }
  const trimmed = url.trim()
  if (!trimmed || BLOCKED_IMAGE_SCHEME_RE.test(trimmed) || NETWORK_PATH_PATTERN.test(trimmed)) {
    return null
  }
  const route = routeNativeChatHref(trimmed)
  if (
    route.kind !== 'file' ||
    NETWORK_PATH_PATTERN.test(route.pathText) ||
    filePreviewForPath(route.pathText)?.kind !== 'image'
  ) {
    return null
  }
  return createNativeChatFileHref(route.pathText, 'literal')
}

function remarkLocalQuoteImageFiles(): (tree: MarkdownNode) => void {
  return (tree) => {
    const definitions = new Map<string, { url?: string; title?: string | null }>()
    function collect(node: MarkdownNode): void {
      if (node.type === 'definition' && node.identifier) {
        const key = node.identifier.toUpperCase()
        if (!definitions.has(key)) {
          definitions.set(key, { url: node.url, title: node.title })
        }
      }
      for (const child of node.children ?? []) {
        collect(child)
      }
    }
    function visit(node: MarkdownNode): void {
      if (node.type === 'image') {
        const rewritten = localQuoteImageRewrite(node.url)
        if (rewritten) {
          node.url = rewritten
        }
      } else if (node.type === 'imageReference' && node.identifier) {
        const def = definitions.get(node.identifier.toUpperCase())
        const rewritten = localQuoteImageRewrite(def?.url)
        if (rewritten) {
          node.type = 'image'
          node.url = rewritten
          node.title = def?.title
        }
      }
      for (const child of node.children ?? []) {
        visit(child)
      }
    }
    collect(tree)
    visit(tree)
  }
}

function QuoteSafeImage({
  src,
  alt
}: {
  src?: string
  alt?: string
}): React.JSX.Element {
  const t = useTranslate()
  const owner = useContext(NativeChatMarkdownImageOwnerContext)
  const fileLinkContext = nativeChatImageFileLinkContext(owner)
  const trimmed = src?.trim() ?? ''
  const route =
    trimmed &&
    !BLOCKED_IMAGE_SCHEME_RE.test(trimmed) &&
    !NETWORK_PATH_PATTERN.test(trimmed)
      ? routeNativeChatHref(trimmed)
      : { kind: 'none' as const }
  const isSafeLocalDeliverable =
    owner?.runtimeContext !== undefined &&
    owner?.runtimeContext !== null &&
    fileLinkContext !== null &&
    route.kind === 'file' &&
    !NETWORK_PATH_PATTERN.test(route.pathText) &&
    filePreviewForPath(route.pathText)?.kind === 'image' &&
    resolveNativeChatFileLink(trimmed, fileLinkContext) !== null

  if (isSafeLocalDeliverable) {
    return <NativeChatDeferredMarkdownImage src={trimmed} alt={alt} />
  }
  const placeholder = t('pelago.colleagueReply.imagePlaceholder', '[Image]')
  const label = alt?.trim() ? `${alt.trim()} ${placeholder}` : placeholder
  return (
    <span data-colleague-inert-image="" className="text-chat-foreground-faint">
      {label}
    </span>
  )
}

function preventQuoteLinkClick(event: React.MouseEvent<HTMLElement>): void {
  event.preventDefault()
  event.stopPropagation()
}

/** Strips links, remote images, media tags, and non-checkbox inputs so untrusted colleague text
 *  can never trigger network requests or clickable outbound navigation. */
const INERT_QUOTE_MARKDOWN_EXTENSION: CommentMarkdownExtension = {
  remarkPlugins: [remarkLocalQuoteImageFiles],
  sanitizeAttributes: {},
  components: {
    a: ({ children }) => (
      <span className="underline underline-offset-2 text-chat-foreground-faint">{children}</span>
    ),
    img: ({ src, alt }) => <QuoteSafeImage src={src} alt={alt} />,
    input: ({ type, checked }) =>
      type === 'checkbox' ? (
        <input
          type="checkbox"
          checked={Boolean(checked)}
          disabled
          readOnly
          tabIndex={-1}
          className="pointer-events-none"
        />
      ) : null,
    video: () => null,
    audio: () => null,
    source: () => null,
    track: () => null,
    iframe: () => null,
    embed: () => null,
    object: () => null,
    area: () => null,
    style: () => null,
    link: () => null,
    script: () => null
  }
}

export const NativeChatColleagueQuoteMarkdown = memo(function NativeChatColleagueQuoteMarkdown({
  content
}: {
  content: string
}): React.JSX.Element {
  return (
    <CommentMarkdownCarouselImageContext.Provider value={false}>
      <CommentMarkdown
        content={content}
        variant="document"
        className="native-chat-markdown text-sm"
        renderCodeBlock={NativeChatPlainCodeBlock}
        extension={INERT_QUOTE_MARKDOWN_EXTENSION}
        onLinkClick={preventQuoteLinkClick}
        allowFileUriLinks={false}
        renderMermaid={false}
        unknownHtmlAsText
        singleTildeStrikethrough={false}
      />
    </CommentMarkdownCarouselImageContext.Provider>
  )
})
