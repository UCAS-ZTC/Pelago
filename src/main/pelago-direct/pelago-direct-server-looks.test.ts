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
