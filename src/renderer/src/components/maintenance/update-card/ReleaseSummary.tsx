import { releaseHeadline } from '@/lib/release-note-language'

const ITEM_PREFIX = '\u2022 '

/**
 * What is new, one point per line. The text comes from the release page, so it is only ever shown
 * as text nodes. Lines starting with "• " are list items (release-body-summary.ts writes them).
 */
export function ReleaseSummary({
  version,
  title,
  description
}: {
  version: string
  title: string
  description: string
}): React.JSX.Element {
  const headline = releaseHeadline(title, version)
  const lines = [...new Set(description.split('\n').filter((line) => line.trim()))]
  const items = lines.filter((line) => line.startsWith(ITEM_PREFIX))
  return (
    <div className="flex flex-col gap-2 text-sm text-muted-foreground">
      {headline && <p className="font-medium text-foreground">{headline}</p>}
      {lines
        .filter((line) => !line.startsWith(ITEM_PREFIX))
        .map((line) => (
          <p key={line}>{line}</p>
        ))}
      {items.length > 0 && (
        <ul className="list-disc space-y-1 pl-4">
          {items.map((line) => (
            <li key={line}>{line.slice(ITEM_PREFIX.length)}</li>
          ))}
        </ul>
      )}
    </div>
  )
}
