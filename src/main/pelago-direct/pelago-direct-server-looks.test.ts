import { describe, expect, it } from 'vitest'
import { isServerLook } from './pelago-direct-server-looks'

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
