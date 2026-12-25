import { EXPORT_CSS } from './export-css'

type BuildMarkdownExportHtmlArgs = {
  title: string
  renderedHtml: string
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** Build a standalone printToPDF document with inline CSS so temp-file loading is independent of the working directory. */
export function buildMarkdownExportHtml(args: BuildMarkdownExportHtmlArgs): string {
  const title = escapeHtml(args.title || 'Untitled')
  // Defense-in-depth meta CSP matching main-process header CSP: zero scripts, zero network/file fetches; inline styles & data: assets only.
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; object-src 'none'; frame-src 'none'; connect-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${title}</title>
<style>${EXPORT_CSS}</style>
</head>
<body>
<div class="orca-export-root">
${args.renderedHtml}
</div>
</body>
</html>`
}
