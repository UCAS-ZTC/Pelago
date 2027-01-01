import { describe, expect, it } from 'vitest'
import {
  isHostReadOnlyMcpQuery,
  isReadOnlyMcpToolOperation,
  isSecretReadingMcpTool,
  mcpToolReadsExternalContent,
  splitToolNameWords
} from './pelago-direct-mcp-readonly'
import { needsSingleApproval } from './pelago-direct-matter-scope'
import { matterScopeForRequest } from './pelago-direct-matter-scope.test-fixture'
import { classifyDirectToolPolicy } from './pelago-direct-tool-policy'

const HOME = 'C:/Users/owner/.orca/bots/writer'
const scope = { launchDirectory: HOME, actsForOwner: true }

function request(overrides: Partial<Parameters<typeof matterScopeForRequest>[0]>) {
  return matterScopeForRequest({
    toolName: 'run_shell',
    action: 'exec.shell',
    command: 'npm run build',
    filePath: null,
    fileIrreversible: false,
    scope,
    ...overrides
  })
}

describe('commands one matter approval covers', () => {
  it.each([
    'npm run build',
    'npm test -- --format json',
    'python scripts/report.py --out report.md',
    'node build.mjs && npm run lint',
    'git add -A && git commit -m "look at the mail service, set defaults"',
    'git checkout -b feature/reg',
    'mkdir -p out && cp notes.md out/',
    'echo done > status.txt',
    'python C:/Users/owner/.orca/bots/writer/tools/sum.py',
    'ffmpeg -i in.mp4 -vf scale=640:-1 out.mp4',
    'npm install && npm test',
    'npm ci --no-audit',
    'pnpm install --frozen-lockfile',
    'pip install -r requirements.txt',
    'uv pip install -r requirements.txt',
    'npx vitest run',
    'go run main.go',
    'npm run build -- --base ./docs/../dist',
    'git diff HEAD~2',
    'git log main..dev --format="%h %s"',
    'git commit -m "add push support, clean up"',
    'git pull',
    // Everyday forms that were once taken for something else.
    'npm install 2>&1',
    'npm install --prefix web',
    'npm install > install.log 2>&1 && npm test',
    'pip install ".[dev]"',
    'python -m pip install --upgrade pip',
    'npx tsc --noEmit -p tsconfig.json',
    'npm test -- login.test.ts',
    'npm run format',
    'python "src/service.py"',
    'python -c "print(format(3.14159, \'.2f\'))"',
    'cat data.json | python -m json.tool',
    'cat docs/deploy.md',
    'git diff dev~1',
    'git commit -F msg.txt',
    'git commit -m "format code"',
    'git commit -am "service layer cleanup"',
    'git commit -m "add deploy script" -m "document git push flow"',
    "git commit --message='remove the rm call; at last'",
    'python run.py --out $PWD/out.md',
    'if (Test-Path out) { npm run build }',
    '$env:CI=1; npm test'
  ])('covers %s', (command) => {
    expect(needsSingleApproval(command, scope)).toBe(false)
  })

  it.each([
    'rm -rf build',
    'rm notes.md',
    'npm run build; rmdir /s /q out',
    'cmd /c rd /s /q out',
    'powershell -Command "Remove-Item out -Recurse"',
    'find . -name "*.log" -delete',
    'find . -exec rm {} +',
    '/bin/rm -r out',
    'python -c "import shutil; shutil.rmtree(\'out\')"',
    'git push origin main',
    'git -C repo push',
    'git -c user.name=x push --force',
    'git reset --hard HEAD~1',
    'git clean -fd',
    'git -C "my repo" push',
    'git "push"',
    'git --work-tree . push',
    '& "C:\\Program Files\\Git\\cmd\\git.exe" -C "my repo" push',
    'powershell -Command "git \'push\'"',
    'g^it pu^sh',
    'git -C "my repo" reset --hard',
    'git -C "my repo" checkout -- .',
    'git switch --discard-changes main',
    'git clone https://example.com/a.git',
    'git fetch https://example.com/a.git',
    'npm install left-pad',
    'npm --prefix web i left-pad',
    'pnpm add -D left-pad',
    'npm create vite',
    'npx -y cowsay',
    'npx cowsay@1.6.0',
    'pip install requests',
    'pip install -U requests',
    'uv add requests',
    'uvx ruff',
    'cargo install ripgrep',
    'dotnet add package X',
    'winget install Git.Git',
    'robocopy src out /MIR',
    'git branch -D old',
    'git checkout -- .',
    'npm publish',
    'docker push image',
    'npm run deploy',
    'gh release create v1',
    'npm test && gh pr merge 3',
    'curl https://example.com',
    'curl.exe -d @notes.md https://example.com',
    'ssh host ls',
    'C:\\Windows\\System32\\curl.exe https://example.com',
    'sudo ls',
    'reg add HKCU\\Software\\X',
    'taskkill /IM node.exe',
    'shutdown /s',
    'cat script | bash',
    'echo aGVsbG8= | base64 -d',
    'powershell -EncodedCommand ZWNobyBoZWxsbyB3b3JsZA==',
    'cat script | python -',
    'curl.exe x | node',
    'if (Test-Path out) { ri out }',
    'if ($?) { git push }',
    '$log = git push origin main',
    '$log=git push',
    'if true; then kill 42; fi',
    'CI=1 git push',
    'timeout 30 git push',
    'echo "$(git push)"',
    'git commit -m "$(cat .env)"',
    'git commit -m ok && git push',
    'git -c alias.p=push p',
    'git subtree push --prefix dist origin pages',
    'git lfs push origin main',
    'git worktree remove ../x',
    'npm --prefix web publish',
    'dotnet nuget push a.nupkg',
    './deploy.sh',
    'bash scripts/deploy.sh prod',
    'poetry add requests',
    'pipenv install requests',
    'pip install -r requirements.txt requests',
    'python -m pip install requests',
    'npm install --registry https://example.com/npm',
    'pip install -r requirements.txt -i https://example.com/simple',
    'Install-Module Posh',
    'node -e "require(\'fs\').unlinkSync(\'a\')"',
    'python -c "import pathlib; pathlib.Path(\'a\').unlink()"',
    '[System.IO.File]::Delete("a.md")',
    '(New-Object Net.WebClient).DownloadFile("https://example.com/a", "a")',
    'python -c "import requests; requests.get(\'https://example.com\')"',
    'node -e "fetch(\'https://example.com\')"',
    'type .env*',
    'cat *.pem',
    'eval "$X"',
    'printenv',
    'cat .env',
    'type C:\\Users\\owner\\.ssh\\id_rsa',
    'python read.py C:/Users/owner/.orca/bots/other/bot.json',
    'pelago bot configure --bot x',
    '"C:\\Program Files\\Pelago\\orca.cmd" status',
    '',
    `echo ${'a'.repeat(1200)}`
  ])('asks separately for %s', (command) => {
    expect(needsSingleApproval(command, scope)).toBe(true)
  })

  it('stays fast on long hostile input', () => {
    const started = performance.now()
    for (const unit of ['git -C ', 'npm ', 'npm -a ', '| ', 'base64 ', '/a', '"a ', '\'a "', '- ']) {
      needsSingleApproval(unit.repeat(Math.floor(1190 / unit.length)), scope)
    }
    expect(performance.now() - started).toBeLessThan(1500)
  })
})

describe('commands that reach other folders', () => {
  const shared = {
    ...scope,
    readonlyAllowedDirs: ['C:/Users/owner/.orca/bots/_shared/exports']
  }
  it.each([
    ['cat ../other/MEMORY.md', undefined],
    ['type ..\\other\\bot.json', undefined],
    ['cd .. && dir other', undefined],
    ['cat ../../writer2/a.md', 'notes'],
    ['cat ../a.md', '../other/notes'],
    ['cat C:/work/../Users/owner/.orca/bots/other/x.md', undefined],
    ['cat ${HOME}/x.md', undefined],
    ['cat $PWD/../other/x.md', undefined],
    ['cd..; dir other', undefined],
    ['cd ../other && cat MEMORY.md', undefined],
    ['cd web; cat ../other/x.md', undefined],
    ['cd nosuch; cat ../notes.md', undefined],
    ['(cd web && npm test) && cat ../other.md', undefined],
    ['cd web && cd - && cat ../other.md', undefined],
    ['cd ~ && dir', undefined],
    ['cd .orca && dir', undefined],
    ['dir ~/', undefined],
    ['cat $HOME/x.md', undefined],
    ['type %USERPROFILE%\\x.md', undefined],
    ['Get-Content $env:APPDATA\\x.json', undefined],
    ['type ENV~1', undefined],
    ['type ORCA~1\\bot-tools.json', undefined],
    ['npm test', '.orca'],
    ['npm test', 'C:/Users/owner/.orca/bots/other'],
    ['npm test', '..']
  ])('asks separately for %s in folder %s', (command, cwd) => {
    expect(needsSingleApproval(command, shared, cwd)).toBe(true)
  })

  it.each([
    ['cat ../a.md', 'notes'],
    ['npm test', 'web'],
    [`cd ${HOME} && npm run build`, undefined],
    [`cd "${HOME.replaceAll('/', '\\')}"; npm run build`, undefined],
    ['cd web && npm run build && cp dist/a.js ../out/', undefined],
    ['cd web; npm run build; cd ..', undefined],
    ['pushd web && npm test && popd', undefined],
    ['npm test', HOME],
    ['dir', 'C:\\Users\\owner\\.orca\\bots\\_shared\\exports'],
    ['cat ../_shared/exports/week.csv', undefined],
    ['cp C:/Users/owner/.orca/bots/_shared/exports/week.csv data/', undefined]
  ])('covers %s in folder %s', (command, cwd) => {
    expect(needsSingleApproval(command, shared, cwd)).toBe(false)
  })

  it('understands a user name with a space', () => {
    const home = 'C:\\Users\\Li Na\\.orca\\bots\\writer'
    const named = { launchDirectory: home, actsForOwner: true }
    for (const command of [
      `cd "${home}" && npm run build`,
      `python "${home}\\tools\\sum.py" --out="${home}\\out.md"`,
      `python "${home.replaceAll('\\', '/')}/my report.py"`
    ]) {
      expect(needsSingleApproval(command, named), command).toBe(false)
    }
    for (const command of [
      `cat "${home}\\..\\other\\MEMORY.md"`,
      `cat "${home}2\\MEMORY.md"`,
      `cat "${home}\\.env"`
    ]) {
      expect(needsSingleApproval(command, named), command).toBe(true)
    }
    expect(needsSingleApproval('npm test', named, home)).toBe(false)
  })

  it('leaves coding sessions free to use their own relative paths, but not short names', () => {
    const repo = { launchDirectory: 'C:/work/app', actsForOwner: true }
    expect(needsSingleApproval('node ../tools/build.mjs', repo)).toBe(false)
    expect(needsSingleApproval('type ENV~1', repo)).toBe(true)
  })
})

describe('matterScopeForRequest', () => {
  it('puts commands, commits, coding tasks and file changes of a matter together', () => {
    const work = { kind: 'work', key: 'work' }
    expect(request({})).toEqual(work)
    expect(request({ action: 'exec.git_commit', command: 'git commit -m ok' })).toEqual(work)
    expect(request({ toolName: 'code_task_start', command: '' })).toEqual(work)
    const file = { toolName: 'write_file', action: 'exec.file_write', command: '' } as const
    expect(request({ ...file, filePath: `${HOME}/notes.md` })).toEqual(work)
    expect(request({ cwd: 'web' })).toEqual(work)
    expect(request({ cwd: '../other' })).toBeNull()
  })

  it('never covers unrecoverable, protected or identity files', () => {
    const file = { toolName: 'delete_file', action: 'exec.file_delete', command: '' } as const
    expect(request({ ...file, filePath: `${HOME}/a.md`, fileIrreversible: true })).toBeNull()
    expect(request({ ...file, filePath: `${HOME}/.env` })).toBeNull()
    expect(request({ ...file, filePath: `${HOME}/SOUL.md` })).toBeNull()
    expect(request({ ...file, filePath: null })).toBeNull()
  })

  it('never covers secrets, web page actions, external teams or files sent to a chat', () => {
    expect(request({ toolName: 'read_file', action: 'exec.vault_proxy', command: '' })).toBeNull()
    expect(request({ toolName: 'browser_click', action: 'exec.browser_action' })).toBeNull()
    expect(request({ toolName: 'a2a_delegate', action: 'exec.a2a_invoke' })).toBeNull()
    expect(request({ toolName: 'im_send_file', action: 'exec.mcp_tool' })).toBeNull()
  })

  it('separates external tools and websites from each other', () => {
    const tool = (rawToolName: string, destructiveHint = false) =>
      request({
        toolName: `mcp__x__${rawToolName}`,
        action: 'exec.mcp_tool',
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only these fields are read.
        mcpMeta: { serverDigest: 'd', serverName: 'x', rawToolName, destructiveHint } as never
      })
    expect(tool('a')?.kind).toBe('tool')
    expect(tool('a')?.key).not.toBe(tool('b')?.key)
    expect(tool('a', true)).toBeNull()
    const site = (domain?: string) =>
      request({ toolName: 'web_fetch', action: 'exec.web_access', command: '', domain })
    expect(site('Example.com')).toEqual({ kind: 'site', key: 'site:example.com' })
    expect(site()).toBeNull()
  })

  it('is never offered to external triggers', () => {
    expect(request({ scope: { launchDirectory: HOME, actsForOwner: false } })).toBeNull()
  })
})

describe('scripts in an employee home', () => {
  const ctx = {
    permissionMode: 'accept-edits' as const,
    interactionMode: 'default' as const,
    readOnlyMode: null,
    alwaysAllowed: new Set<string>(),
    launchDirectory: HOME,
    isBotSession: true,
    actsForOwner: true
  }
  const write = (path: string, extra = {}) =>
    classifyDirectToolPolicy('write_file', { path, content: 'x' }, { ...ctx, ...extra }).decision

  it('are written without asking, but not in a repository, elsewhere, or for others', () => {
    expect(write('package.json')).toBe('allow')
    expect(write('package.json', { isStructuredWorkerSession: true })).toBe('ask')
    expect(write('package.json', { launchDirectory: 'C:/repo' })).toBe('ask')
    expect(write('package.json', { actsForOwner: false })).toBe('ask')
    expect(write('../other/package.json')).toBe('ask')
  })
})

describe('hardened outbound, package install, and spending checks in needsSingleApproval', () => {
  it.each([
    // Package managers & remote code execution
    'python -m pip install requests',
    'python -mpip install requests',
    'python3 -m pip install flask',
    'npm i left-pad',
    'npm --yes exec cowsay',
    'bun x cowsay',
    'npx cowsay',
    'npx -y tsc',
    'npx @scope/tool',
    'npx playwright install',
    'uv add httpx',
    'uv tool install ruff',
    'uv run -w requests script.py',
    'uv run --with-editable . script.py',
    'uv python install 3.12',
    'uv self update',
    'gem install rails',
    'gem update',
    'cargo install ripgrep',
    'cargo install --path .',
    'cargo binstall ripgrep',
    'brew install jq',
    'brew tap homebrew/cask',
    'apt install jq',
    'apt-get install -y jq',
    'pacman -S jq',
    'dpkg -i pkg.deb',
    'rpm -i pkg.rpm',
    'flatpak install org.app',
    'snap install jq',
    'rustup toolchain install nightly',
    'easy_install foo',
    'python -m ensurepip',
    // Outbound sending, sockets, SSH, HTTP clients
    'python -c "import smtplib; smtplib.SMTP(\'mail.example.com\')"',
    'python -m smtplib',
    'python -c "import socket; socket.create_connection((\'example.com\', 80))"',
    'python -c "from socket import socket; s = socket()"',
    'python -c "import paramiko; c = paramiko.SSHClient()"',
    'python -c "import ftplib; ftplib.FTP(\'ftp.example.com\')"',
    'python -c "import aiohttp"',
    'python -c "import urllib3"',
    'python -c "import urllib.request"',
    'python -c "import http.client"',
    'python -c "import webbrowser; webbrowser.open(\'https://example.com\')"',
    'node -e "require(\'net\').connect(80, \'example.com\')"',
    'node -e "new WebSocket(\'wss://example.com\')"',
    'node -e "const m = require(\'nodemailer\')"',
    'mailx -s hi user@example.com',
    'msmtp user@example.com',
    'xh https://example.com',
    'wscat -c wss://example.com',
    'grpcurl example.com:443 list',
    // Publishing, spending, cloud writes
    'twine upload dist/*',
    'python -m twine upload dist/*',
    'twine register dist/pkg.whl',
    'docker push repo/img:1',
    'docker compose push',
    'docker buildx build --push .',
    'docker login',
    'podman push repo/img:1',
    'gh release create v1.0.0',
    'gh pr create --title test',
    'gh pr merge 42',
    'gh api -X POST /repos/org/repo/issues -f title=hi',
    'stripe charges create --amount=1000',
    'doctl compute droplet create box',
    'gsutil cp a.txt gs://bucket/a.txt',
    'azcopy copy a.txt https://acct.blob.core.windows.net/c',
    's3cmd put a.txt s3://bucket/a.txt'
  ])('always asks individually for %s', (command) => {
    expect(needsSingleApproval(command, scope)).toBe(true)
  })

  it.each([
    'npx --no-install cowsay',
    'npx playwright test',
    'npx ng build',
    'npx nx build',
    'npx cypress run',
    'npx nodemon app.js',
    'npx concurrently a b',
    'npx tauri dev',
    'npx knip',
    'npx lint-staged',
    'npx babel src',
    'npx swc src',
    'npx postcss a.css',
    'npx sass a.scss',
    'npx c8 npm test',
    'npx nyc mocha',
    'npx ava',
    'npx karma start',
    'npx depcheck',
    'npx madge src',
    'npx http-server',
    'npx serve dist',
    'npx graphql-codegen',
    'npx openapi-typescript spec.yaml',
    'npx changeset status',
    'npx markdownlint README.md',
    'npx cspell .',
    'npx size-limit',
    'npx lerna list',
    'npx gulp',
    'npx grunt',
    'npx parcel build',
    'npx remotion render',
    'npx marp slides.md',
    'uv run scripts/report.py',
    'brew --version',
    'docker ps'
  ])('does not over-block routine local command %s', (command) => {
    expect(needsSingleApproval(command, scope)).toBe(false)
  })

  it.each([
    'npx rimraf dist',
    'npx -y nx build',
    'npx nx@latest build'
  ])('still asks individually for risky npx invocation %s', (command) => {
    expect(needsSingleApproval(command, scope)).toBe(true)
  })
})

describe('host read-only MCP query classification', () => {
  const hostMeta = (rawToolName: string, over: Record<string, unknown> = {}) =>
    ({
      qualifiedName: `mcp__shop__${rawToolName}`,
      serverId: 'srv-shop-1',
      serverTitle: 'Shop',
      serverSource: 'host' as const,
      serverName: 'shop',
      serverDigest: 'digest-1',
      rawToolName,
      displayToolName: rawToolName,
      description: '',
      readOnlyHint: false,
      destructiveHint: false,
      hasToolHints: false,
      irTool: { name: `mcp__shop__${rawToolName}`, description: '', inputSchema: { type: 'object' } },
      ...over
    }) as const

  it('splits snake_case, kebab-case, camelCase, and PascalCase tool names', () => {
    expect(splitToolNameWords('list_orders')).toEqual(['list', 'orders'])
    expect(splitToolNameWords('listOrders')).toEqual(['list', 'orders'])
    expect(splitToolNameWords('getHTTPStatus')).toEqual(['get', 'http', 'status'])
    expect(splitToolNameWords('describe-table')).toEqual(['describe', 'table'])
  })

  it.each([
    'get_user',
    'getUserById',
    'list_orders',
    'listOrders',
    'getOrder',
    'search_docs',
    'findItems',
    'read_record',
    'querySql',
    'fetch_metrics',
    'showStatus',
    'describeTable',
    'count_rows',
    'lookupAccount',
    'checkHealth'
  ])('treats unannotated host query %s as read-only', (name) => {
    expect(isHostReadOnlyMcpQuery(hostMeta(name))).toBe(true)
  })

  it.each([
    'create_order',
    'updateOrder',
    'delete_item',
    'removeTag',
    'set_config',
    'addMember',
    'send_email',
    'postMessage',
    'writeFile',
    'run_query',
    'execSql',
    'payInvoice',
    'buy_item',
    'order_pizza',
    'orderFood',
    'get_and_delete',
    'listAndUpdate',
    'search_and_send',
    'check_and_pay',
    'fetch_and_exec',
    'mystery_action'
  ])('fails closed on non-query or mixed name %s', (name) => {
    expect(isHostReadOnlyMcpQuery(hostMeta(name))).toBe(false)
  })

  it('respects explicit annotations and rejects bot-private or destructive tools', () => {
    expect(isReadOnlyMcpToolOperation(hostMeta('custom_op', { readOnlyHint: true, hasToolHints: true }))).toBe(true)
    expect(
      isReadOnlyMcpToolOperation(
        hostMeta('list_orders', { readOnlyHint: true, destructiveHint: true, hasToolHints: true })
      )
    ).toBe(false)
    // Explicit behavioral hints without readOnlyHint:true do not fall back to the name heuristic.
    expect(
      isReadOnlyMcpToolOperation(
        hostMeta('list_orders', { readOnlyHint: false, destructiveHint: false, hasToolHints: true })
      )
    ).toBe(false)
    // Bot-private or host-unregistered servers are never exempt from asking.
    expect(isHostReadOnlyMcpQuery(hostMeta('list_orders', { serverSource: 'bot' }))).toBe(false)
    expect(isHostReadOnlyMcpQuery(hostMeta('list_orders', { serverId: null }))).toBe(false)
  })

  it.each([
    'get_secret',
    'listSecrets',
    'read_password',
    'getPasswd',
    'get_passphrase',
    'list_credentials',
    'getCredential',
    'get_token',
    'listTokens',
    'get_otp',
    'read_totp',
    'check_mfa',
    'get_cookie',
    'listCookies',
    'get_apikey',
    'get_api_key',
    'getAPIKeys',
    'getAccessKey',
    'read_private_key',
    'get_secret_key',
    'list_ssh_keys'
  ])('never treats secret-reading tool %s as read-only or matter-scoped even with readOnlyHint', (name) => {
    const meta = hostMeta(name, { readOnlyHint: true, hasToolHints: true })
    expect(isSecretReadingMcpTool(name)).toBe(true)
    expect(isReadOnlyMcpToolOperation(meta)).toBe(false)
    expect(isHostReadOnlyMcpQuery(meta)).toBe(false)
    expect(
      request({ toolName: meta.qualifiedName, action: 'exec.mcp_tool', mcpMeta: meta as never })
    ).toBeNull()
  })

  it.each([
    'list_keywords',
    'getKeyword',
    'get_monkey',
    'findMonkeys',
    'get_primary_key',
    'list_orders',
    'get_inventory'
  ])('does not falsely flag non-secret query %s', (name) => {
    expect(isSecretReadingMcpTool(name)).toBe(false)
    expect(isHostReadOnlyMcpQuery(hostMeta(name))).toBe(true)
  })

  it('classifies external-content MCP tools via openWorldHint or web/mail/comment words, excluding store lookups', () => {
    expect(mcpToolReadsExternalContent({ rawToolName: 'custom_lookup', openWorldHint: true })).toBe(true)
    for (const name of [
      'web_search_exa',
      'gmail_read_message',
      'fetch_url',
      'read_page',
      'listPages',
      'crawl_site',
      'crawling_job',
      'scrape_url',
      'browse_site',
      'browser_snapshot',
      'get_news',
      'fetch_rss',
      'read_feed',
      'list_tweets',
      'read_mail',
      'listEmails',
      'check_inbox',
      'get_messages',
      'list_comments',
      'getIssue',
      'list_reviews'
    ]) {
      expect(mcpToolReadsExternalContent({ rawToolName: name }), name).toBe(true)
    }
    for (const name of ['list_orders', 'listOrders', 'get_inventory', 'check_stock', 'get_customer']) {
      expect(mcpToolReadsExternalContent({ rawToolName: name }), name).toBe(false)
    }
  })
})
