"""Join only a live, identical remote-test; never read a past run from disk."""
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess as sp
import sys
import tempfile
import time

HOSTS = ('calabii', 'calabii-02')
PROBE = r'''# probe host
set -eu -o pipefail
root=$(docker info -f '{{.DockerRootDir}}')
free=$(df -P -BG ~ "$root" | awk 'NR > 1 {sub(/G$/, "", $4); print $4}' | sort -n | head -1)
[ "$free" -ge MIN_FREE ] || { echo full; exit; }
lock=/tmp/plasma-remote-test.lock
if [ -e "$lock" ]; then
  exec 9>>"$lock"
  flock -n 9 || { echo busy; exit; }
fi
other=$(docker ps --filter name=plasma-city-test- --format '{{.Names}}')
if [ -n "$other" ]; then echo busy; else echo idle; fi'''


def ssh(host, cmd):
    try:
        proc = sp.run(['ssh', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=4', host, cmd],
                      stdin=sp.DEVNULL, stdout=sp.PIPE, text=True, timeout=10)
        return proc.stdout.strip() if not proc.returncode else ''
    except sp.TimeoutExpired:
        return ''


def choose(min_free):
    busy = []
    for host in HOSTS:
        state = ssh(host, PROBE.replace('MIN_FREE', str(int(min_free))))
        print(f'remote-test: {host} {state or "unavailable"}', file=sys.stderr)
        if state == 'idle':
            return host
        if state == 'busy':
            busy.append(host)
    if busy:
        return busy[0]  # join the normal bounded flock queue
    sys.exit(3)


def git(*args):
    return sp.check_output(['git', *args])


def fingerprint(sha, base, mode, host, image):
    if git('status', '--porcelain', '--untracked-files=normal') or git('rev-parse', 'HEAD').strip().decode() != sha:
        return None
    digest = hashlib.sha256(json.dumps([sha, base, mode, host, image,
                                       os.getenv('REMOTE_TEST_MIN_FREE_GB', '30'),
                                       os.getenv('REMOTE_TEST_WAIT_MINUTES', '60')]).encode())
    for name in ('remote-test', 'remote-test-flight.py', 'affected-packages'):
        data = Path(__file__).with_name(name).read_bytes()
        if data != git('show', f'{sha}:scripts/{name}'):
            return None
        digest.update(hashlib.sha256(data).digest())
    # Export attributes and replacement refs can change an archive even at
    # the same SHA. Hash the exact export, not just the revision name.
    with sp.Popen(['git', 'archive', '--format=tar', sha], stdout=sp.PIPE) as archive:
        for chunk in iter(lambda: archive.stdout.read(1024 * 1024), b''):
            digest.update(chunk)
        if archive.wait():
            sys.exit('remote-test: git archive failed')
    if base:
        digest.update(git('diff', '--name-only', '--no-renames', base, sha))
    return digest.hexdigest()


def publish(summary, pr):
    if os.getenv('REMOTE_TEST_SUMMARY_FILE'):
        Path(os.environ['REMOTE_TEST_SUMMARY_FILE']).write_text(summary)
    if pr:
        sp.run(['gh', 'pr', 'comment', pr, '--body-file', '-'], input=summary, text=True, check=True)


def main(sha, base, mode, host, image, pr):
    start = time.monotonic()
    script = Path(__file__).with_name('remote-test')
    cmd = [str(script), '--fresh', '--rev', sha, '--' + mode]
    if host:
        cmd.extend(['--host', host])
    if base:
        cmd.extend(['--base', base])
    key = fingerprint(sha, base, mode, host, image)
    if not key:
        os.execv(script, cmd + (['--pr', pr] if pr else []))
    common = Path(git('rev-parse', '--git-common-dir').decode().strip())
    path = common / ('remote-test-' + key)
    # Only a client that encountered an exclusive kernel lock can join.
    # The leader unlinks before writing; followers read their already-open
    # descriptors. A crash leaves either an empty file or no name at all.
    while True:
        fd = os.open(path, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
        with os.fdopen(fd, 'r+b') as stream:
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                print('remote-test: waiting for identical run', flush=True)
                deadline = start + int(os.getenv('REMOTE_TEST_WAIT_MINUTES', '60')) * 60
                while True:
                    try:
                        fcntl.flock(fd, fcntl.LOCK_SH | fcntl.LOCK_NB)
                        break
                    except BlockingIOError:
                        if time.monotonic() >= deadline:
                            return 4
                        time.sleep(.25)
                raw = stream.read()
                if not raw or os.fstat(fd).st_nlink:
                    continue
                try:
                    actual, image_id, summary = json.loads(raw)
                except ValueError:
                    continue
                if actual not in HOSTS or (host and actual != host):
                    continue
                current = ssh(actual, "docker image inspect -f '{{.Id}}' plasma-city-test:" + image.split(':')[1] + '-v4')
                if current != image_id or fingerprint(sha, base, mode, host, image) != key:
                    continue
                summary = summary.replace('reused=no', 'original execution', 1)
                summary += f'\nConcurrent result: reused=yes, wait={int(time.monotonic()-start)}s, execution=0s (table: original run).\n'
                print(summary)
                publish(summary, pr)
                return 0
            if not os.fstat(fd).st_nlink:
                continue
            stream.truncate(0)
            with tempfile.TemporaryDirectory() as tmp:
                out = Path(tmp) / 'summary'
                try:
                    rc = sp.call(cmd, env=dict(os.environ, REMOTE_TEST_SUMMARY_FILE=str(out)))
                finally:
                    path.unlink()
                if out.exists():
                    summary = out.read_text()
                    match = re.search(r'^\| host \| `(calabii(?:-02)?)` .*\n\| image ID \| `(sha256:[0-9a-f]{64})`', summary, re.M)
                    if (rc == 0 and match and summary.startswith('### remote-test: PASS\n')
                            and fingerprint(sha, base, mode, host, image) == key):
                        stream.write(json.dumps([*match.groups(), summary]).encode())
                        stream.flush()
                    fcntl.flock(fd, fcntl.LOCK_UN)
                    publish(summary, pr if rc != 4 else '')
                return rc


if __name__ == '__main__':
    if sys.argv[1] == 'choose':
        print(choose(sys.argv[2]))
    else:
        sys.exit(main(*sys.argv[1:]))
