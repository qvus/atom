#!/bin/sh
set -eu
cd "$(dirname "$0")"
root=$(pwd -P)
port=${PORT:-3210}
case "$port" in ''|*[!0-9]*) exit 2;; esac
[ "$port" -gt 0 ] && [ "$port" -le 65535 ] || exit 2
runtime="$(git rev-parse --git-path atom-service)"
mkdir -p "$runtime"
log="$runtime/$port.log"
listener() { lsof -nP -t -iTCP:"$port" -sTCP:LISTEN 2>/dev/null | sort -u; }
owns() {
  case "$1" in ''|*[!0-9]*) return 1;; esac
  ps -p "$1" -o command= | grep -Eq '^([^ ]*/)?node (\./)?server\.js$' &&
  [ "$root" -ef "$(lsof -a -p "$1" -d cwd -Fn | sed -n 's/^n//p')" ]
}
command -v lsof >/dev/null || { echo 'Install lsof'; exit 1; }
pid=$(listener)
if [ -n "$pid" ] && ! owns "$pid"; then echo "Port $port belongs to another process"; exit 1; fi
case "$1" in
  start)
    if [ -n "$pid" ]; then echo "Atom already running ($pid)"; exit 0; fi
    nohup node server.js </dev/null >>"$log" 2>&1 &
    pid=$!
    for i in $(seq 1 80); do
      if [ "$(listener)" = "$pid" ]; then echo "Atom http://localhost:$port ($pid)"; exit 0; fi
      kill -0 "$pid" 2>/dev/null || break
      sleep .1
    done
    if owns "$pid"; then kill -TERM "$pid"; fi
    echo "Start failed. See $log"; exit 1;;
  stop)
    if [ -z "$pid" ]; then echo 'Atom already stopped'; exit 0; fi
    owns "$pid" && kill -TERM "$pid"
    for i in $(seq 1 60); do
      if [ -z "$(listener)" ] && ! kill -0 "$pid" 2>/dev/null; then echo 'Atom stopped'; exit 0; fi
      sleep .1
    done
    echo 'Shutdown incomplete'; exit 1;;
  status)
    if [ -n "$pid" ]; then echo "Atom running ($pid) port $port"; else echo "Atom stopped ($port)"; fi;;
esac
