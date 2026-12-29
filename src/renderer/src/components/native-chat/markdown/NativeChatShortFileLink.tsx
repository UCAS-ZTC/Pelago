// Renders a shortened file-name link for inline-code absolute file paths in company mode employee replies.
import { Children, cloneElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import type { Element } from 'hast'
import type { CommentMarkdownLinkClickHandler } from '@/components/comment-markdown/comment-markdown-element-renderers'
import { markdownNodeDirection } from '@/components/comment-markdown/markdown-text-direction'
import { useTranslate } from '@/i18n/use-translate'
import {
  shortenInlineAbsoluteFilePath,
  type ShortenedInlineFilePath
} from './native-chat-short-file-path'

type CodeElementProps = { node?: { tagName?: string }; children?: ReactNode }

function plainCodeText(children: ReactNode): string | null {
  if (typeof children === 'string') {
    return children
  }
  if (Array.isArray(children) && children.every((item) => typeof item === 'string')) {
    return children.join('')
  }
  return null
}

/** Extracts the single inline `<code>` element when an anchor wraps solely inline code text. */
export function resolveShortenedInlineCodeLink(
  href: string | undefined,
  children: ReactNode
): { codeElement: ReactElement<CodeElementProps>; shortened: ShortenedInlineFilePath } | null {
  const items = Children.toArray(children)
  if (items.length !== 1) {
    return null
  }
  const only = items[0]
  if (!isValidElement<CodeElementProps>(only)) {
    return null
  }
  if (only.props.node?.tagName !== 'code' && only.type !== 'code') {
    return null
  }
  const text = plainCodeText(only.props.children)
  if (text === null) {
    return null
  }
  const shortened = shortenInlineAbsoluteFilePath(href, text)
  return shortened ? { codeElement: only, shortened } : null
}

export function NativeChatShortFileLink({
  node,
  href,
  codeElement,
  shortened,
  onLinkClick
}: {
  node?: Element
  href?: string
  codeElement: ReactElement<CodeElementProps>
  shortened: ShortenedInlineFilePath
  onLinkClick?: CommentMarkdownLinkClickHandler
}): React.JSX.Element {
  const t = useTranslate()
  const handleActivate = (event: React.MouseEvent<HTMLAnchorElement>): void => {
    event.stopPropagation()
    event.preventDefault()
    onLinkClick?.(event, href)
  }
  return (
    <a
      dir={markdownNodeDirection(node)}
      href={href || undefined}
      target="_blank"
      rel="noreferrer"
      title={shortened.fullPath}
      aria-label={t('pelago.chat.fileLinkAria', '{{name}}, file, {{path}}', {
        name: shortened.fileName,
        path: shortened.fullPath
      })}
      data-full-file-path={shortened.fullPath}
      className="break-all text-primary underline underline-offset-2 hover:text-primary/80"
      onClick={handleActivate}
      onAuxClick={(event) => {
        if (event.button === 1) {
          handleActivate(event)
        }
      }}
    >
      {cloneElement(codeElement, {}, shortened.displayName)}
    </a>
  )
}
