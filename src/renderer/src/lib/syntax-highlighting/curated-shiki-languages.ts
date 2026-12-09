// Curated everyday developer languages for Shiki; drops ~170 niche grammars to cut ~6 MiB and ~200 chunks.
import type { LanguageRegistration } from 'shiki/core'

export type CuratedShikiLanguageInfo = {
  id: string
  name: string
  aliases?: readonly string[]
  import: () => Promise<{ default: LanguageRegistration[] }>
}

export const CURATED_SHIKI_LANGUAGES: readonly CuratedShikiLanguageInfo[] = [
  {
    id: 'bat',
    name: 'Batch File',
    aliases: ['batch', 'cmd'],
    import: () => import('shiki/langs/bat.mjs')
  },
  { id: 'c', name: 'C', import: () => import('shiki/langs/c.mjs') },
  { id: 'cmake', name: 'CMake', import: () => import('shiki/langs/cmake.mjs') },
  { id: 'cpp', name: 'C++', aliases: ['c++'], import: () => import('shiki/langs/cpp.mjs') },
  {
    id: 'csharp',
    name: 'C#',
    aliases: ['c#', 'cs'],
    import: () => import('shiki/langs/csharp.mjs')
  },
  { id: 'css', name: 'CSS', import: () => import('shiki/langs/css.mjs') },
  { id: 'csv', name: 'CSV', import: () => import('shiki/langs/csv.mjs') },
  { id: 'diff', name: 'Diff', import: () => import('shiki/langs/diff.mjs') },
  {
    id: 'docker',
    name: 'Dockerfile',
    aliases: ['dockerfile'],
    import: () => import('shiki/langs/docker.mjs')
  },
  { id: 'dotenv', name: 'dotEnv', import: () => import('shiki/langs/dotenv.mjs') },
  { id: 'go', name: 'Go', import: () => import('shiki/langs/go.mjs') },
  {
    id: 'graphql',
    name: 'GraphQL',
    aliases: ['gql'],
    import: () => import('shiki/langs/graphql.mjs')
  },
  { id: 'groovy', name: 'Groovy', import: () => import('shiki/langs/groovy.mjs') },
  { id: 'hcl', name: 'HashiCorp HCL', import: () => import('shiki/langs/hcl.mjs') },
  { id: 'html', name: 'HTML', import: () => import('shiki/langs/html.mjs') },
  { id: 'http', name: 'HTTP', import: () => import('shiki/langs/http.mjs') },
  { id: 'ini', name: 'INI', aliases: ['properties'], import: () => import('shiki/langs/ini.mjs') },
  { id: 'java', name: 'Java', import: () => import('shiki/langs/java.mjs') },
  {
    id: 'javascript',
    name: 'JavaScript',
    aliases: ['js', 'cjs', 'mjs'],
    import: () => import('shiki/langs/javascript.mjs')
  },
  { id: 'json', name: 'JSON', import: () => import('shiki/langs/json.mjs') },
  { id: 'json5', name: 'JSON5', import: () => import('shiki/langs/json5.mjs') },
  { id: 'jsonc', name: 'JSON with Comments', import: () => import('shiki/langs/jsonc.mjs') },
  { id: 'jsonl', name: 'JSON Lines', import: () => import('shiki/langs/jsonl.mjs') },
  { id: 'jsx', name: 'JSX', import: () => import('shiki/langs/jsx.mjs') },
  {
    id: 'kotlin',
    name: 'Kotlin',
    aliases: ['kt', 'kts'],
    import: () => import('shiki/langs/kotlin.mjs')
  },
  { id: 'lean', name: 'Lean 4', aliases: ['lean4'], import: () => import('shiki/langs/lean.mjs') },
  { id: 'log', name: 'Log file', import: () => import('shiki/langs/log.mjs') },
  { id: 'lua', name: 'Lua', import: () => import('shiki/langs/lua.mjs') },
  {
    id: 'make',
    name: 'Makefile',
    aliases: ['makefile'],
    import: () => import('shiki/langs/make.mjs')
  },
  {
    id: 'markdown',
    name: 'Markdown',
    aliases: ['md'],
    import: () => import('shiki/langs/markdown.mjs')
  },
  {
    id: 'mermaid',
    name: 'Mermaid',
    aliases: ['mmd'],
    import: () => import('shiki/langs/mermaid.mjs')
  },
  { id: 'nginx', name: 'Nginx', import: () => import('shiki/langs/nginx.mjs') },
  { id: 'php', name: 'PHP', import: () => import('shiki/langs/php.mjs') },
  {
    id: 'powershell',
    name: 'PowerShell',
    aliases: ['ps', 'ps1', 'pwsh'],
    import: () => import('shiki/langs/powershell.mjs')
  },
  { id: 'prisma', name: 'Prisma', import: () => import('shiki/langs/prisma.mjs') },
  {
    id: 'proto',
    name: 'Protocol Buffer 3',
    aliases: ['protobuf'],
    import: () => import('shiki/langs/proto.mjs')
  },
  { id: 'python', name: 'Python', aliases: ['py'], import: () => import('shiki/langs/python.mjs') },
  {
    id: 'regexp',
    name: 'RegExp',
    aliases: ['regex'],
    import: () => import('shiki/langs/regexp.mjs')
  },
  { id: 'ruby', name: 'Ruby', aliases: ['rb'], import: () => import('shiki/langs/ruby.mjs') },
  { id: 'rust', name: 'Rust', aliases: ['rs'], import: () => import('shiki/langs/rust.mjs') },
  { id: 'scss', name: 'SCSS', import: () => import('shiki/langs/scss.mjs') },
  {
    id: 'shellscript',
    name: 'Shell',
    aliases: ['bash', 'sh', 'shell', 'zsh'],
    import: () => import('shiki/langs/shellscript.mjs')
  },
  {
    id: 'shellsession',
    name: 'Shell Session',
    aliases: ['console'],
    import: () => import('shiki/langs/shellsession.mjs')
  },
  { id: 'sql', name: 'SQL', import: () => import('shiki/langs/sql.mjs') },
  { id: 'svelte', name: 'Svelte', import: () => import('shiki/langs/svelte.mjs') },
  { id: 'swift', name: 'Swift', import: () => import('shiki/langs/swift.mjs') },
  {
    id: 'terraform',
    name: 'Terraform',
    aliases: ['tf', 'tfvars'],
    import: () => import('shiki/langs/terraform.mjs')
  },
  { id: 'toml', name: 'TOML', import: () => import('shiki/langs/toml.mjs') },
  { id: 'tsx', name: 'TSX', import: () => import('shiki/langs/tsx.mjs') },
  {
    id: 'typescript',
    name: 'TypeScript',
    aliases: ['ts', 'cts', 'mts'],
    import: () => import('shiki/langs/typescript.mjs')
  },
  { id: 'vue', name: 'Vue', import: () => import('shiki/langs/vue.mjs') },
  { id: 'vue-html', name: 'Vue HTML', import: () => import('shiki/langs/vue-html.mjs') },
  { id: 'xml', name: 'XML', import: () => import('shiki/langs/xml.mjs') },
  { id: 'yaml', name: 'YAML', aliases: ['yml'], import: () => import('shiki/langs/yaml.mjs') },
  { id: 'zig', name: 'Zig', import: () => import('shiki/langs/zig.mjs') }
]

const curatedLanguageByTag = new Map<string, CuratedShikiLanguageInfo>()
for (const entry of CURATED_SHIKI_LANGUAGES) {
  curatedLanguageByTag.set(entry.id, entry)
  for (const alias of entry.aliases ?? []) {
    curatedLanguageByTag.set(alias, entry)
  }
}

export function findCuratedShikiLanguage(tag: string): CuratedShikiLanguageInfo | undefined {
  return curatedLanguageByTag.get(tag.trim().toLowerCase())
}
