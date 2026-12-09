import {
  getCodeBlockLanguageLabel,
  isKnownCodeBlockLanguage
} from '@/components/editor/rich-markdown/code-blocks/rich-markdown-code-block-languages'

// Static metadata table for fence badges without statically importing Shiki's grammar loader graph.
const CODE_FENCE_LANGUAGE_NAMES: Readonly<Record<string, { id: string; name: string }>> = {
  bat: { id: 'bat', name: 'Batch File' },
  batch: { id: 'bat', name: 'Batch File' },
  cmd: { id: 'bat', name: 'Batch File' },
  'c++': { id: 'cpp', name: 'C++' },
  cmake: { id: 'cmake', name: 'CMake' },
  csharp: { id: 'csharp', name: 'C#' },
  'c#': { id: 'csharp', name: 'C#' },
  cs: { id: 'csharp', name: 'C#' },
  csv: { id: 'csv', name: 'CSV' },
  docker: { id: 'docker', name: 'Dockerfile' },
  dockerfile: { id: 'docker', name: 'Dockerfile' },
  dotenv: { id: 'dotenv', name: 'dotEnv' },
  gql: { id: 'graphql', name: 'GraphQL' },
  groovy: { id: 'groovy', name: 'Groovy' },
  hcl: { id: 'hcl', name: 'HashiCorp HCL' },
  http: { id: 'http', name: 'HTTP' },
  ini: { id: 'ini', name: 'INI' },
  properties: { id: 'ini', name: 'INI' },
  js: { id: 'javascript', name: 'JavaScript' },
  cjs: { id: 'javascript', name: 'JavaScript' },
  mjs: { id: 'javascript', name: 'JavaScript' },
  json5: { id: 'json5', name: 'JSON5' },
  jsonc: { id: 'jsonc', name: 'JSON with Comments' },
  jsonl: { id: 'jsonl', name: 'JSON Lines' },
  jsx: { id: 'jsx', name: 'JSX' },
  kt: { id: 'kotlin', name: 'Kotlin' },
  kts: { id: 'kotlin', name: 'Kotlin' },
  lean: { id: 'lean', name: 'Lean 4' },
  lean4: { id: 'lean', name: 'Lean 4' },
  log: { id: 'log', name: 'Log file' },
  lua: { id: 'lua', name: 'Lua' },
  make: { id: 'make', name: 'Makefile' },
  makefile: { id: 'make', name: 'Makefile' },
  md: { id: 'markdown', name: 'Markdown' },
  mmd: { id: 'mermaid', name: 'Mermaid' },
  nginx: { id: 'nginx', name: 'Nginx' },
  php: { id: 'php', name: 'PHP' },
  ps: { id: 'powershell', name: 'PowerShell' },
  ps1: { id: 'powershell', name: 'PowerShell' },
  pwsh: { id: 'powershell', name: 'PowerShell' },
  prisma: { id: 'prisma', name: 'Prisma' },
  proto: { id: 'proto', name: 'Protocol Buffer 3' },
  protobuf: { id: 'proto', name: 'Protocol Buffer 3' },
  py: { id: 'python', name: 'Python' },
  rb: { id: 'ruby', name: 'Ruby' },
  regex: { id: 'regexp', name: 'RegExp' },
  regexp: { id: 'regexp', name: 'RegExp' },
  rs: { id: 'rust', name: 'Rust' },
  sh: { id: 'shell', name: 'Shell' },
  shellscript: { id: 'shell', name: 'Shell' },
  zsh: { id: 'shell', name: 'Shell' },
  shellsession: { id: 'shellsession', name: 'Shell Session' },
  console: { id: 'shellsession', name: 'Shell Session' },
  svelte: { id: 'svelte', name: 'Svelte' },
  terraform: { id: 'terraform', name: 'Terraform' },
  tf: { id: 'terraform', name: 'Terraform' },
  tfvars: { id: 'terraform', name: 'Terraform' },
  toml: { id: 'toml', name: 'TOML' },
  ts: { id: 'typescript', name: 'TypeScript' },
  cts: { id: 'typescript', name: 'TypeScript' },
  mts: { id: 'typescript', name: 'TypeScript' },
  tsx: { id: 'tsx', name: 'TSX' },
  vue: { id: 'vue', name: 'Vue' },
  'vue-html': { id: 'vue-html', name: 'Vue HTML' },
  yml: { id: 'yaml', name: 'YAML' },
  zig: { id: 'zig', name: 'Zig' }
}

/** Prefer picker labels, then highlighting names/aliases, then the original fence tag. */
export function getCodeFenceLanguageLabel(tag: string): string {
  const key = tag.trim().toLowerCase()
  if (isKnownCodeBlockLanguage(key)) {
    return getCodeBlockLanguageLabel(key)
  }
  const info = CODE_FENCE_LANGUAGE_NAMES[key]
  if (!info) {
    return tag
  }
  return isKnownCodeBlockLanguage(info.id) ? getCodeBlockLanguageLabel(info.id) : info.name
}
