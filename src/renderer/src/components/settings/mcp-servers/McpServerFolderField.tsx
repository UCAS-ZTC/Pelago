// The folder a command server starts in, for one that reads its settings from there. Empty: the home folder.
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'

export function McpServerFolderField({
  id,
  value,
  onChange
}: {
  id: string
  value: string
  onChange: (value: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-settings-detail text-muted-foreground">
        {t('pelago.mcp.folder', 'Folder it starts in')}
      </label>
      <Input
        id={id}
        variant="code"
        className="h-7"
        title={value}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      <p className="text-xs text-muted-foreground">
        {t(
          'pelago.mcp.folderHint',
          'Only for a tool that reads its settings from a folder. Leave it empty otherwise.'
        )}
      </p>
    </div>
  )
}
