// Commands as people and models really write them: several lines, comments, here-documents, variables, wrappers.
import { describe, expect, it } from 'vitest'
import { needsSingleApproval } from './pelago-direct-matter-scope'

const HOME = 'C:/Users/owner/.orca/bots/writer'
const scope = { launchDirectory: HOME, actsForOwner: true }
const folders = new Set([`${HOME}/web`, `${HOME}/scripts`])
const asks = (command: string): boolean =>
  needsSingleApproval(command, scope, undefined, (path) => folders.has(path))
const lines = (...parts: string[]): string => parts.join('\n')

describe('programs are found wherever they stand', () => {
  it.each([
    // An apostrophe in a comment, a text or a message must not hide what follows.
    lines("# Don't forget the build", 'npm run build', 'npm publish'),
    lines('cat > a.md <<EOF', "It's here", 'EOF', 'pip install requests'),
    lines("cat > a.md <<'EOF'", "It's here", 'EOF', 'git stash drop'),
    lines("@'", "We don't know.", "'@ | Set-Content a.md", 'npm publish'),
    lines("git commit -m @'", "fix: it didn't work", "'@", 'gh pr create --fill'),
    lines("# don't", 'git reset --hard'),
    lines("# don't", 'ri out -Recurse'),
    lines("<# don't #>", 'kill 42'),
    "git commit -m 'don'\\''t' && npm publish",
    'echo "5\\" screen"; npm publish',
    'echo "5`" screen"; npm publish',
    'echo "$(cat <<EOF\nit\'s\nEOF\n)"; npm publish',
    lines('pip install `', '  pandas openpyxl'),
    lines('npm install \\', '  left-pad'),
    lines('npm \\', ' publish'),
    lines('bash <<EOF', 'npm publish', 'EOF'),
    lines("cat > x.sh <<'EOF'", 'npm publish', 'EOF', 'bash x.sh'),
    'echo "npm publish" > x.sh; bash x.sh',
    'Get-ChildItem | ForEach-Object { npm publish }',
    'ls | % { $_.Delete() }',
    'ls | xargs -I {} npm publish {}',
    // Nothing a shell would accept.
    'echo "open'
  ])('asks for %j', (command) => {
    expect(asks(command)).toBe(true)
  })

  it.each([
    'python -m twine upload dist/*',
    'py -3 -m pip install requests',
    'python -u -m pip install requests',
    'python -X utf8 -m pip install requests',
    'python -m poetry publish',
    'uv run pip install x',
    'uv run --with=rich python a.py',
    'poetry run pip install x',
    'docker exec -u root app npm install x',
    'docker compose exec app npm install x',
    'corepack pnpm add x',
    'cross-env CI=1 npm publish',
    'wsl npm publish',
    'powershell npm publish',
    'git bisect run npm publish',
    'Start-Process npm -ArgumentList "install left-pad"',
    'Start-Process -FilePath npm -ArgumentList install,left-pad',
    'node -e "require(\'child_process\').execSync(\'npm publish\')"',
    'python -c "import os; os.system(\'npm publish\')"',
    lines('python - <<EOF', 'import subprocess', "subprocess.run(['npm', 'publish'])", 'EOF')
  ])('sees through %j', (command) => {
    expect(asks(command)).toBe(true)
  })

  it.each([
    'python deploy.py',
    'node scripts/deploy.js',
    './scripts/deploy-prod.sh',
    'npm run deploy-prod',
    'npm run docs:deploy',
    'npm run release',
    'cdk deploy',
    'serverless deploy',
    'mkdocs gh-deploy',
    'npx hexo deploy',
    'npx changeset publish',
    'npx semantic-release',
    'npx gh-pages -d dist',
    'flit publish',
    './gradlew publishToMavenCentral',
    'docker buildx build --push .',
    'hf upload me/model .'
  ])('asks before publishing with %s', (command) => {
    expect(asks(command)).toBe(true)
  })

  it.each([
    'env',
    'Get-ChildItem Env:',
    `echo $${['OPENAI', 'API', 'KEY'].join('_')}`,
    `$env:${['GITHUB', 'TOKEN'].join('_')}`,
    'cat /proc/self/environ',
    'npx create-react-app my-app',
    'npm exec cowsay',
    'npx playwright install chromium',
    'apk add git',
    'conda create -n x numpy',
    'bundle add rails',
    'python -c "import urllib.request; urllib.request.urlretrieve(u, f)"',
    'python -c "import httpx; httpx.get(u)"',
    'node -e "require(\'https\').get(u)"',
    'python -c "import os; os.rmdir(\'x\')"',
    'node -e "fs.promises.rm(\'x\')"',
    'docker system prune -af',
    'git checkout HEAD~1 src/app.ts',
    'git checkout src/app.ts',
    'git restore src/app.ts',
    'git stash drop',
    'git config user.name x',
    'Set-ItemProperty HKCU:\\Software\\X -Name a -Value 1',
    '[Environment]::SetEnvironmentVariable("A", "1", "User")',
    'Stop-Service spooler',
    'msiexec /i a.msi',
    'git show HEAD:.npmrc'
  ])('asks for %s', (command) => {
    expect(asks(command)).toBe(true)
  })
})

describe('variables and folders', () => {
  it.each([
    'f=.env; cat $f',
    'F="../other/MEMORY.md"; cat "$F"',
    'ENV_FILE=.env.production npm run build',
    'KEY_FILE=certs/server.key node a.js',
    '$f = "C:\\Users\\owner\\.orca\\bots\\other\\MEMORY.md"; Get-Content $f',
    '$p = "$HOME\\.ssh\\config"; Get-Content $p',
    '$d = "..\\other"; cd $d; Get-Content MEMORY.md',
    'd=..; cat $d/other/MEMORY.md',
    'd=.; d=..; cat $d/other/MEMORY.md',
    'cd $d; Get-Content MEMORY.md',
    'cat $dir/MEMORY.md',
    '& "C:\\Users\\owner\\.orca\\bots\\other\\tools\\run.ps1"',
    '../other/run.sh',
    '~/bin/tool',
    // The folder may be missing, or the step before it may fail.
    'cd nosuch; cd ..; cat other/MEMORY.md; cat ../notes.md',
    'npm test && cd web; cat ../notes.md',
    'echo x > .env',
    'grep KEY .env',
    'grep -e KEY .env',
    'cat a.md > ../other/a.md'
  ])('asks for %s', (command) => {
    expect(asks(command)).toBe(true)
  })

  it.each([
    'cd web; npm test; cd ..; git status --short',
    lines('Set-Location web', 'npm run build', 'Set-Location ..', 'git status --short'),
    'cd web; npm run build; Copy-Item dist\\app.js ..\\out\\',
    'mkdir new; cd new; npm test; cd ..; git status',
    '$out = "out"; Copy-Item a.md "$out\\a.md"',
    'OUT=dist; mkdir -p "$OUT/css"',
    "awk '{print $NF/2}' a.txt",
    'cp a.md "out/$(date +%F)/a.md"',
    'cat $(pwd)/a.md'
  ])('covers %s', (command) => {
    expect(asks(command)).toBe(false)
  })

  it('looks only into the employee\'s own folder', () => {
    const looked: string[] = []
    const spaced = 'C:/Users/Li Na/.orca/bots/writer'
    for (const command of ['cd //server/share; ls', 'cd D:/data; ls', 'cd ../../x; ls', 'cd web; ls ..']) {
      needsSingleApproval(command, { ...scope, launchDirectory: spaced }, undefined, (path) => {
        looked.push(path)
        return true
      })
    }
    expect(looked).toEqual([`${spaced}/web`])
  })

  it('stays fast on a long chain of folders', () => {
    const started = performance.now()
    const chain = Array.from({ length: 90 }, (_, index) => `cd d${index}`).join('; ')
    expect(asks(`${chain}; npm test`)).toBe(true)
    expect(asks(`a=xxxxxxxx; ${'a=$a$a; '.repeat(100)}`)).toBe(false)
    expect(performance.now() - started).toBeLessThan(500)
  })
})

describe('content is not taken for commands', () => {
  it.each([
    'find . -name "*.ts" -not -path "*/.git/*" | head',
    'find . -path ./.git -prune -o -name "*.ts" -print',
    'Get-ChildItem -Recurse | Where-Object { $_.FullName -notlike "*\\.git\\*" }',
    'Get-ChildItem -Recurse -Exclude node_modules,.git',
    'Get-ChildItem -Recurse -Exclude node_modules, .git',
    'tar czf a.tgz --exclude=.git src',
    'grep -rn "x" --exclude-dir=.git src',
    'rg -g "!.git" x',
    'grep -rn "fetch(" src',
    'rg "fetch\\(" src',
    'grep -rn "process.env" src',
    'grep -rn "curl" docs',
    'grep -rn "git push" docs',
    'Select-String -Path a.md -Pattern "rm -rf"',
    "jq -r '.key' a.json",
    '$items | ForEach-Object { $_.Key }',
    'echo ".env" >> .gitignore',
    'echo "run npm publish by hand"',
    'git remote -v',
    'git config --get user.name',
    'git stash list',
    'git submodule status',
    'git add -f x',
    'git restore --staged a.ts',
    lines("python - <<'EOF'", 'for x in range(3):', '    pass', 'service = 2', 'EOF'),
    lines("@'", 'print(1)', 'pass', "'@ | python -"),
    lines("cat > notes.md <<'EOF'", 'Use curl to fetch it; rm the rest.', 'EOF'),
    lines("@'", 'Use curl to fetch it.', "'@ | Set-Content notes.md"),
    lines("cat > notes.md <<'EOF'", 'Use curl.', 'EOF', 'git add notes.md'),
    lines("git commit -F - <<'EOF'", 'Tidy up', '', 'service: remove the rm call', 'EOF'),
    lines("git commit -m @'", 'Tidy up', 'service: remove the rm call; it is gone', "'@"),
    lines(`git commit -m "$(cat <<'EOF'`, "Don't rm .env files", 'service layer', 'EOF', ')"'),
    'npm install *> install.log',
    lines('npm install \\', '  --no-audit'),
    lines('pip install \\', '  -r requirements.txt'),
    'pip install -qr requirements.txt',
    'pip install dist/x-1.0-py3-none-any.whl',
    "sed -i -e 's/localhost/example/g' c.yaml",
    'grep -e authenticationError a.ts',
    'dotnet tool restore',
    'dotnet add app.csproj reference lib.csproj',
    'uv run ruff format .',
    'python -m pytest tests/test_deploy.py',
    'npm run build:release',
    'git checkout release/v1.2',
    'mkdir deploy',
    'echo "it\'s done"',
    lines('# rm the old one later', 'npm run build')
  ])('covers %j', (command) => {
    expect(asks(command)).toBe(false)
  })

  it('still judges a script that is written and started in one go', () => {
    const script = (last: string): string =>
      lines("cat > get.py <<'EOF'", 'import requests', 'requests.get(u)', 'EOF', last)
    expect(asks(script('python get.py'))).toBe(true)
    expect(asks(script('git add get.py'))).toBe(false)
  })
})
