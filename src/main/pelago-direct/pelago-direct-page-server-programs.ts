// Programs that start a web server, and who can reach it when the command names no address. The defaults are read from
// the programs' own sources (serve 14.2, http-server 14.1, vite 8.4, next 16.5, astro 7.4, webpack-dev-server 6.5,
// parcel 2.16, Angular CLI 22.3, gatsby-cli 5.16, react-scripts 5.0, Flask 3.1, uvicorn 0.58, Django 6.1, Streamlit 1.69,
// Python's http.server), not from memory: several of them are open to the whole network unless they are told otherwise.

export type ServerProgram = {
  /** Options that name the address it listens at. */
  address: readonly string[]
  /** Without an address other computers can reach it. Also true where the default could not be read. */
  isOpen: boolean
  /** The address option may stand alone, and then opens it to everybody. */
  addressMayBeEmpty?: boolean
  ports: readonly string[]
  port: number
  /** What to add so that only this computer reaches it; null when no option does. */
  here: ((port: number) => readonly string[]) | null
  /** It shows the files of a folder and runs nothing out of it. */
  onlyShowsFiles?: boolean
  /** Options after which it does more than that. */
  doesMore?: RegExp
  /** It never sends a visitor on to another address. */
  neverRedirects?: boolean
  folder?: readonly string[]
  /** The first plain argument is the folder. */
  namesFolder?: boolean
  /** Its settings file may name an address too, which the command line overrules. */
  settings?: RegExp
  /** Further options that take a value. */
  withValue?: readonly string[]
  /** Which first words start a server; without this every call does. */
  starts?: RegExp
  /** First words that are commands of it and no folder, with the port each listens at when it is another one. */
  commands?: Readonly<Record<string, number | null>>
}

const HOST = ['--host'] as const
const PORT = ['--port', '-p'] as const
const host = (): readonly string[] => ['--host', '127.0.0.1']

export const PYTHON_FILES: ServerProgram = {
  address: ['--bind', '-b'],
  isOpen: true,
  ports: [],
  port: 8000,
  here: () => ['--bind', '127.0.0.1'],
  onlyShowsFiles: true,
  doesMore: /^--cgi$/,
  neverRedirects: true,
  folder: ['--directory', '-d'],
  withValue: ['--protocol', '-p']
}

export const SERVER_PROGRAMS: ReadonlyMap<string, ServerProgram> = new Map<string, ServerProgram>([
  ['serve', {
    address: ['--listen', '-l', '-p'], isOpen: true, ports: [], port: 3000,
    here: (port) => ['-l', `tcp://127.0.0.1:${port}`],
    onlyShowsFiles: true, doesMore: /^(?:-c|--config|-S|--symlinks)(?:=|$)/, namesFolder: true,
    withValue: ['-c', '--config', '--ssl-cert', '--ssl-key', '--ssl-pass']
  }],
  ['http-server', {
    address: ['-a'], isOpen: true, ports: ['-p', '--port'], port: 8080, here: () => ['-a', '127.0.0.1'],
    onlyShowsFiles: true, doesMore: /^(?:-P|--proxy\S*)(?:=|$)/, namesFolder: true,
    withValue: ['-c', '-U', '-P', '--proxy', '-C', '-K', '--username', '--password', '-t', '-e', '--ext']
  }],
  ['live-server', { address: HOST, isOpen: true, ports: ['--port'], port: 8080, here: () => ['--host=127.0.0.1'], namesFolder: true }],
  ['vite', {
    address: HOST, addressMayBeEmpty: true, isOpen: false, ports: ['--port'], port: 5173, here: host,
    settings: /^vite\.config\.[cm]?[jt]s$/, namesFolder: true, starts: /^(?!(?:build|optimize)$)/,
    commands: { dev: null, serve: null, preview: 4173 },
    withValue: ['-c', '--config', '--base', '-l', '--logLevel', '-m', '--mode', '--outDir']
  }],
  ['next', {
    address: ['--hostname', '-H'], isOpen: true, ports: PORT, port: 3000, here: () => ['-H', '127.0.0.1'],
    namesFolder: true, starts: /^(?!(?:build|lint|info|telemetry|typegen|export|upgrade|analyze|internal|experimental-\S+)$)/,
    commands: { dev: null, start: null }
  }],
  ['astro', {
    address: HOST, addressMayBeEmpty: true, isOpen: false, ports: ['--port'], port: 4321, here: host,
    settings: /^astro\.config\.[cm]?[jt]s$/, starts: /^(?:dev|preview)$/
  }],
  ['nuxt', { address: HOST, addressMayBeEmpty: true, isOpen: true, ports: PORT, port: 3000, here: host, namesFolder: true, starts: /^(?:dev|preview)$/, commands: { dev: null, preview: null } }],
  ['nuxi', { address: HOST, addressMayBeEmpty: true, isOpen: true, ports: PORT, port: 3000, here: host, namesFolder: true, starts: /^(?:dev|preview)$/, commands: { dev: null, preview: null } }],
  ['webpack', { address: HOST, isOpen: true, ports: ['--port'], port: 8080, here: host, starts: /^(?:serve|server|s)$/ }],
  ['webpack-dev-server', { address: HOST, isOpen: true, ports: ['--port'], port: 8080, here: host }],
  ['parcel', { address: HOST, isOpen: true, ports: PORT, port: 1234, here: host, starts: /^(?!(?:build|watch|help)$)/ }],
  ['ng', {
    address: HOST, isOpen: false, ports: ['--port'], port: 4200, here: host,
    settings: /^angular\.json$/, starts: /^(?:serve|s|dev)$/
  }],
  ['gatsby', { address: ['--host', '-H'], isOpen: false, ports: PORT, port: 8000, here: host, starts: /^(?:develop|serve)$/, commands: { develop: null, serve: 9000 } }],
  ['react-scripts', { address: [], isOpen: true, ports: [], port: 3000, here: null, starts: /^start$/ }],
  ['flask', {
    address: ['--host', '-h'], isOpen: false, ports: PORT, port: 5000, here: host, starts: /^run$/, settings: /^\.(?:flask)?env$/,
    withValue: ['--app', '-A', '-e', '--env-file']
  }],
  ['uvicorn', { address: HOST, isOpen: false, ports: ['--port'], port: 8000, here: host }],
  ['streamlit', {
    address: ['--server.address'], isOpen: true, ports: ['--server.port'], port: 8501,
    here: () => ['--server.address', '127.0.0.1'], starts: /^run$/
  }]
])

/** They make a page of this computer reachable from the internet. */
export function opensTunnel(program: string, args: readonly string[]): boolean {
  if (args.length === 0 || args.some((arg) => /^(?:--?version|--?help|version|help)$/.test(arg))) {
    return false
  }
  const first = args.find((arg) => !arg.startsWith('-')) ?? ''
  switch (program) {
    case 'ngrok':
      return !/^(?:config|authtoken|update|diagnose|completion|credits)$/.test(first)
    case 'cloudflared':
      return first === 'tunnel' && !args.some((arg) => /^(?:list|info|login|cleanup|delete|create|route)$/.test(arg))
    case 'tailscale':
      return /^(?:funnel|serve)$/.test(first) && !args.some((arg) => /^(?:status|off|reset)$/.test(arg))
    case 'localtunnel':
    case 'lt':
    case 'bore':
    case 'frpc':
    case 'zrok':
    case 'pinggy':
      return true
    case 'devtunnel':
      return /^(?:host|port)$/.test(first)
    case 'code':
      return first === 'tunnel'
    case 'ssh':
      return args.some((arg) => /^-\w*R/.test(arg))
    default:
      return false
  }
}
