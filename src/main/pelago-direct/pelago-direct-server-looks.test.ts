import { describe, expect, it } from 'vitest'
import { isServerLook } from './pelago-direct-server-looks'

describe('a look at a server', () => {
  it.each([
    'ls -la /var/log', 'df -h', 'free -m', 'uptime', 'cat /etc/os-release', 'tail -n 100 /var/log/syslog',
    'ps aux | grep nginx | head -20', 'systemctl status nginx --no-pager', 'journalctl -u nginx -n 50 --no-pager',
    'docker ps -a', 'docker logs --tail 50 web 2>&1 | tail -5', 'du -sh /srv 2>/dev/null', 'cd /srv && ls; pwd',
    "find /srv -name '*.log' -mtime -1", 'ss -tulpn', 'ip addr', 'git status', 'git log --oneline -5', 'date',
    'nvidia-smi', 'cat access.log | sort -rn | uniq -c'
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
    'cat /etc/shadow', 'cat /root/.ssh/id_rsa', 'cat /srv/app/.env', 'cat /proc/1/environ', 'cat ~/.bash_history',
    'cat /root/.bash_history', 'head /root/.my.cnf', 'grep -r password /srv', 'grep -Rn key /etc', 'ls /srv | cat /srv/tls/site.key'
  ])('not, for what it would show: %s', (command) => expect(isServerLook(command)).toBe(false))
})
