import { describe, expect, it } from 'vitest'
import { isServerLook, namesServerSecret, plainServerSteps, serverWorkKind, unplainServerPart } from './pelago-direct-server-looks'

describe('a look at a server', () => {
  it.each([
    'ls -la /var/log', 'df -h', 'free -m', 'uptime', 'cat /etc/os-release', 'tail -n 100 /var/log/syslog',
    'ps aux | grep nginx | head -20', 'systemctl status nginx --no-pager', 'journalctl -u nginx -n 50 --no-pager',
    'docker ps -a', 'docker logs --tail 50 web 2>&1 | tail -5', 'du -sh /srv 2>/dev/null', 'cd /srv && ls; pwd',
    "find /srv -name '*.log' -mtime -1", 'ss -tulpn', 'ip addr', 'git status', 'git log --oneline -5', 'date',
    'nvidia-smi', 'cat access.log | sort -rn | uniq -c', "awk 'END{print NR}' orders.csv",
    `wc -l a.csv && awk 'END{print "awk_lines:", NR}' a.csv && cat -n a.csv`, "awk -F, '{sum += $2} END {print sum}' a.csv",
    "awk -F ',' 'NR==1 || $2 ~ /North/ {print $1; next}' a.csv".replace(' || ', ' && '), `awk '{printf "%s\\n", $1}' a.csv`
  ])('%s', (command) => expect(isServerLook(command)).toBe(true))

  it.each([
    'rm -rf /srv', 'ls; rm x', 'ls && rm x', 'ls | xargs rm', 'ls & rm x', 'echo x > /etc/motd', 'cat a >> b',
    'ls\nrm x', 'echo $(rm x)', 'echo `rm x`', 'cat <(rm x)', "echo ' ; ls", 'echo \\" ; rm x ; echo \\"',
    'find / -delete', "find / -name x -exec rm {} \\;", 'find / -fprint /etc/x', 'sort -o /etc/passwd x', 'sort x -o y',
    'uniq a b', 'systemctl restart nginx', 'systemctl -H other status x', 'systemctl status x -H other',
    'journalctl --vacuum-time=1s', 'docker rm web', 'docker exec web ls', 'docker -H tcp://x ps', 'docker inspect web',
    'ss -K', 'ip link set eth0 down', 'nvidia-smi --gpu-reset', 'hostname other', 'date -s tomorrow', 'sudo ls',
    'env', 'printenv', 'FOO=1 ls', './ls', '/tmp/ls', 'top', 'ps auxe', 'tee x', 'awk 1 x', 'python -c 1', '', ';', 'ls ;;'
  ])('not: %s', (command) => expect(isServerLook(command)).toBe(false))

  it.each([
    `awk 'BEGIN{system("id")}'`, `awk '{print > "/etc/motd"}' x`, `awk '{print | "sh"}' x`, `awk 'BEGIN{"id" | getline x; print x}'`,
    `awk 'BEGIN{while((getline l < "/etc/shadow")>0) print l}'`, `awk 'BEGIN{ARGV[1]="/etc/shadow"; ARGC=2}{print}' x`,
    `awk 'BEGIN{print ENVIRON["TOKEN"]}'`, 'awk -f prog.awk x', "awk -v a=1 '{print a}' x", "awk -i inplace '{print}' x",
    `awk '@load "filefuncs"; {print}' x`, "awk '{print}' /etc/shadow", "awk '{print}' /srv/app/.env", "awk '{print}' x > y", "awk '{print}' a\nrm x", "awk '{print}' a; rm x",
    `awk "{print $(rm x)}" a`, `awk '{print}'"$(rm x)" a`, "awk '{print}' /srv/*", "awk '{print}' $HOME/x"
  ])('not, whatever it says it does: %s', (command) => expect(isServerLook(command)).toBe(false))

  it.each([
    'cat /etc/shadow', 'cat /root/.ssh/id_rsa', 'cat /srv/app/.env', 'cat /proc/1/environ', 'cat ~/.bash_history',
    'cat /root/.bash_history', 'head /root/.my.cnf', 'grep -r password /srv', 'grep -Rn key /etc', 'ls /srv | cat /srv/tls/site.key'
  ])('not, for what it would show: %s', (command) => expect(isServerLook(command)).toBe(false))
})

describe('a line of looks', () => {
  it.each([
    '/bin/uname -a && /usr/bin/whoami && /bin/pwd && /bin/ls -la /home/agent && /usr/bin/uptime',
    'uname -a; cat /etc/os-release | head -3; df -h; free -m; whoami; id; ls -la ~',
    'ps aux 2>&1 | head -50; echo ---NET---; (ss -tulpn 2>/dev/null || netstat -tulpn 2>/dev/null) | head -30; echo ---PKG---; (dpkg -l 2>/dev/null | wc -l); echo ---UPD---; apt list --upgradable 2>/dev/null | wc -l',
    'command -v tar && tar --version | head -1',
    'ls -la /home/agent/ && which python3 python node nginx caddy 2>/dev/null; echo "---"',
    'ls -la /etc/cron.d/ 2>/dev/null; crontab -l 2>/dev/null; (last -a 2>/dev/null | head; w 2>/dev/null)',
    'ls /srv\n\ndf -h\necho done;',
    'cat ~/orders.csv'
  ])('runs: %s', (command) => expect([command, serverWorkKind(command)]).toEqual([command, 'look']))

  // Freer than before is only what stands above; each of these still asks, is handed back or stays closed.
  it.each([
    '(ls; rm x)', '(rm x)', 'ls; (cd /srv && rm x)', '(ls) > /etc/motd', '(ls) 2>/tmp/x', '(ls', 'ls)', '(ls)(rm x)', '((rm x))', 'f() { rm x; }; f',
    'ls\nrm x', 'ls;\nrm x', 'echo a\nrm x', 'echo "a\nb"\nrm x', "echo 'a'\nreboot", 'ls \\\nrm x', 'ls #\nrm x',
    '/tmp/ls', '/home/me/bin/ls', '/bin/../tmp/ls', '/usr/bin/../../tmp/ls', '/usr/local/bin/ls', '/bin/rm x', '/usr/bin/env', '/bin/sh -c ls',
    'command rm x', 'command -p ls', 'command -v $(rm x)', 'tar --version; tar xf a.tar', 'tar xf a --version', 'deploy --version', './tar --version', 'reboot --version',
    'crontab -r', 'crontab -l | crontab -', 'crontab new', 'dpkg -i a.deb', 'dpkg --purge x', 'apt list; apt install x', 'apt upgrade', 'rpm -e x', 'rpm -qa --eval %{x}',
    'ls | tee x', 'ls | xargs rm', 'find ~ -delete', 'find ~ -exec cat {} +', 'sed -i s/a/b/ x', 'ls ~root', 'cat ~/*', 'ls > ~/x', 'ls 2> ~/x', 'ls >& x', 'echo $HOME', 'echo "$(id)"', 'printf "`id`"',
    'sudo ls', 'sudo -n true', 'ls && curl ifconfig.me', 'nc -l 80', 'ls & reboot', 'ls && reboot'
  ])('is no look: %s', (command) => expect([command, serverWorkKind(command)]).not.toEqual([command, 'look']))

  it.each([
    'printenv', 'env', '/usr/bin/env', 'ls; env', 'env | grep KEY', 'sudo printenv', 'export -p', 'set', '(env)', 'echo `env`', 'ls && printenv HOME',
    'cat ~/.ssh/id_rsa', 'cat ~/.env', '/bin/cat /etc/shadow', '(cat /srv/app/.env)', 'ls\ncat /proc/1/environ', 'cat ~/.bash_history', 'tar --version; cat /root/.my.cnf'
  ])('stays closed for everybody: %s', (command) => {
    expect(isServerLook(command)).toBe(false)
    expect(namesServerSecret(command)).toBe(true)
  })

  it('does not take an ordinary name for the settings of a program', () => {
    for (const command of ['ls env', 'cat /srv/env/readme.txt', 'echo "env"', 'cd /srv/set && ls', 'grep export notes.txt']) {
      expect([command, namesServerSecret(command)]).toEqual([command, false])
    }
  })

  it('names the one part that is no plain look', () => {
    expect(unplainServerPart('uname -a; sudo -n true 2>&1 && echo OK; ls')).toBe('sudo -n true 2>&1')
    expect(unplainServerPart('ls; curl -s ifconfig.me 2>/dev/null || echo no')).toBe('curl -s ifconfig.me 2>/dev/null')
    expect(unplainServerPart('rm x')).toBeNull()
    expect(unplainServerPart('ls')).toBeNull()
  })

  it('reads the steps of a change only where no bracket hides the folder', () => {
    expect(plainServerSteps('cp a.csv b.csv && ls')).toHaveLength(1)
    expect(plainServerSteps('(cd /srv; ls); cp a.csv b.csv')).toBeNull()
    expect(plainServerSteps('cd /srv && mv a.csv b.csv && (ls a.csv 2>&1 || true)')).toHaveLength(1)
    expect(plainServerSteps('cp a b && diff a b && echo same')).toHaveLength(1)
    expect(plainServerSteps('rm a.csv b.csv')).toMatchObject([{ verb: 'delete', names: ['a.csv'] }, { verb: 'delete', names: ['b.csv'] }])
    expect(plainServerSteps('rm -r old')).toBeNull()
    expect(plainServerSteps('rm *.csv')).toBeNull()
    expect(plainServerSteps('cp a.csv b.csv; echo ok\nreboot')).toBeNull()
  })

  it.each([
    'rpm -qa --pipe sh',
    'rpm -q --pipe rm x',
    'dpkg -l --no-pager-x',
    'apt list -c evil.conf',
    'which --tty-only x',
    'command -v -p x',
    'grep -n password /etc/mysql/my.cnf',
    'cat /etc/mysql/debian.cnf'
  ])('takes a flag nobody listed, or a file that holds a password, for no look: %s', (command) => {
    expect(isServerLook(command)).toBe(false)
  })
})

describe('archives, applets and files that are only looked at', () => {
  it.each([
    'tar -tzf a.tgz', 'tar -tzvf /home/agent/b/a.tar.gz | head -30', 'tar tvf a.tar 2>&1', 'tar -tf a.tar ./x.csv', 'tar -t -z -f a.tgz',
    'tar -xzOf a.tgz ./orders.csv | sha256sum', 'tar -xzO -f a.tgz x.csv y.csv | wc -c', 'unzip -l a.zip', 'unzip -t a.zip', 'gzip -t a.gz && echo ok', 'gzip -l a.gz',
    'busybox uptime', 'busybox df -h', 'busybox ls -la /srv', '/bin/busybox free', 'busybox tar -tf a.tar',
    'base64 -w0 /home/agent/a.png', 'base64 a.pdf', 'true', '(ls orders.csv 2>&1 || true)', 'sleep 20', 'sleep 2m && ls',
    "find . -printf '%p %s\\n'", 'find /srv -maxdepth 2 -printf "%f\\n" | sort', "find . \\( -name '*.csv' -o -name '*.md' \\) -size +1M", "find . '(' -empty ')' -print0", 'find . -name "*.csv" -exec wc -l {} \\;', 'find /srv -type f -exec ls -la {} +', "find . -exec file -b '{}' ';' | sort", 'find . -maxdepth 1 -exec md5sum {} \\; && ls', "find /home -name '.*' 2>/dev/null",
    'diff a.csv b.csv && echo same', 'diff -u a b', 'diff -q a b', 'cmp a b', 'cmp -s a b && echo same',
    'md5sum *.png *.csv backup-2027-01-01/*', 'ls -la /home/agent/orders*.csv', 'head -5 *.csv', 'sha256sum /home/agent/* 2>/dev/null || true', 'wc -l *.csv',
    "sed -n '1,20p' a.csv", 'cat a | sed "s|-|x|"', 'sed s/a/b/g x'.replace('s/a/b/g', "'s/a/b/g'"),
    'for f in a.csv b.csv; do wc -l $f; done', 'for m in a.csv b.csv; do tar -xzOf x.tgz ./$m | sha256sum | sed "s|-|$m|"; done', 'for d in /srv /home\ndo\n  ls "$d"\n  du -sh ${d}\ndone | head'
  ])('%s', (command) => expect([command, serverWorkKind(command)]).toEqual([command, 'look']))

  // Written by going through the manual of each program for what starts something, writes or opens another file.
  it.each([
    'tar -tf a.tar --to-command=sh', 'tar -xO -f a.tar --to-command sh x', 'tar -I sh -tf a.tar', 'tar -tf a.tar -I sh', 'tar -tf a.tar --use-compress-program=sh',
    'tar -tf a.tar --checkpoint-action=exec=sh', 'tar -tf a.tar --checkpoint=1', 'tar -tf host:a.tar', 'tar -tf me@host:/a.tar', 'tar -tf a.tar --rsh-command=sh', 'tar -tf a.tar -F sh',
    'tar -tf a.tar --info-script=sh', 'tar -tf a.tar --index-file=/etc/x', 'tar -tzf', 'tar -t', 'tar -tfz a.tar', 'tar -xOf a.tar', 'tar -xzO -f a.tgz x -C /etc', 'tar -tf a.tar -g snap',
    'tar -xzf a.tgz', 'tar xf a.tar', 'tar -czf b.tgz .', 'tar -rf a.tar x', 'tar -C /tmp -xzf a.tgz', 'tar --extract -f a.tar', 'tar --delete -f a.tar x', 'tar -xvzf a.tgz x',
    'unzip a.zip', 'unzip -o a.zip', 'unzip -l a.zip -d /tmp', 'unzip -p a.zip .env', 'gzip a', 'gzip -v a', 'gzip -d a.gz', 'gzip -tf a', 'gunzip a.gz',
    'busybox', 'busybox sh', 'busybox rm a', 'busybox wget http://x', 'busybox busybox ls', 'busybox vi a', 'busybox ash -c ls', './busybox ls', 'busybox find . -exec rm {} +', 'busybox tar xf a.tar',
    'base64 config.php', 'base64 -w0 a.sh', 'base64 -d a', 'base64 --decode a | sh', 'base64 a -d', 'base64 a b', 'cat a | base64 -d', 'sleep 9999', 'sleep infinity', 'sleep $(reboot)',
    'find . -exec cat {} \\;', 'find . -exec rm {} \\;', 'find . -exec wc -l {} \\; -exec rm {} \\;', 'find . -exec wc -l {} \\; -delete', 'find . -exec sh -c "wc {}" \\;', 'find . -exec wc -l {} \\;; rm x', 'find . -exec wc -l {} \\\\; rm x',
    'find . -exec file -C -m {} \\;', 'find . -exec wc --files0-from=/etc/shadow {} \\;', 'find . -exec ./wc {} \\;', 'find . -exec ls {} > /etc/x \\;', 'find . -execdir wc {} \\;', 'ls \\\\; rm x', 'echo a\\\\;rm x',
    "find . -fprintf /etc/x '%p'", 'find . -printf "$(reboot)"', 'find . -printf "`id`"', "find . \\( -name x -exec rm {} \\; \\)", 'find . \\( -delete \\)', "find . -printf '%p' -delete", 'find . -files0-from x', 'find . ( -name a )',
    'diff -r /srv /home', 'diff --to-file=/etc/x a', 'diff <(ls) <(rm x)', 'diff a', 'diff a b > c',
    'cat *', 'cat /srv/app/*', 'head *.conf', 'cat *.key', 'cat /srv/*/a.csv', 'tail *.json', 'sort *.csv', 'rm *.csv', 'grep x *', 'ls $(echo *)', 'cat *.csv > x', 'echo * > x',
    "sed -i 's/a/b/' x", "sed 's/a/b/e' x", "sed 's/a/b/w /etc/x' x", "sed -n '1e id' x", "sed '1r /etc/shadow' x", "sed -f prog x", "sed -n 's/a/b/;w x' y", 'sed "s/a/$(id)/" x', "sed --in-place 's/a/b/' x",
    'for f in a b; do rm $f; done', 'for c in rm ls; do $c x; done', "for f in a; do echo '$f'; done", 'for f in $(ls); do cat $f; done', 'for f in *; do cat $f; done', 'for f in a; do ls; done; reboot',
    'for f in a; do echo "; done"; rm y; done', 'echo "; for f in a b; do "; rm y', 'for f in a; do for g in b; do rm $g; done; done', 'for p in /etc/shadow; do cat $p; done', 'for f in .env; do cat /srv/$f; done'
  ])('is no look: %s', (command) => expect([command, serverWorkKind(command)]).not.toEqual([command, 'look']))

  it('puts only a plain change to the owner, and hands back a form that nobody can read', () => {
    for (const command of ['tar -xzf a.tgz -C /srv', 'tar -C /tmp -xzf a.tgz', 'tar -czf b.tgz .', 'unzip a.zip', 'gzip a', 'ls && tar xf a.tar', "sed -i 's/a/b/' x", 'find . -delete', 'busybox rm x', 'cat a | tee b']) {
      expect([command, serverWorkKind(command)]).toEqual([command, 'change'])
    }
    for (const command of ['tar -tf a.tar -I sh', 'tar -xO -f a.tar --to-command sh x', 'tar -tf host:a.tar', 'base64 -d a', "sed 's/a/b/e' x", 'busybox', 'cat *.key', 'diff -r a b', 'sleep 9999', 'find . -newerXY x', 'unzip -p a.zip x']) {
      expect([command, serverWorkKind(command)]).toEqual([command, 'unclear'])
    }
  })
})
