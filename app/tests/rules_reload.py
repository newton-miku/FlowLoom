#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Check offline validation and transactional SIGHUP with synthetic rules and flows."""
import json
import os
from pathlib import Path
import signal
import socket
import subprocess
import sys
import tempfile

from samples import http_flow, health
from socket_integration import PROJECT, read_json, request_detail, send_events, wait_for

sys.path.insert(0, str(PROJECT / 'engine/tools'))
from index import compile_index, LOCAL, EXACT, HTTP  # noqa: E402
from rulec import build  # noqa: E402

DAEMON = Path(sys.argv[1] if len(sys.argv) > 1 else './flowloomd').resolve()


def image(version, *domains, **change):
    service = dict(id=1001, category='Example', name='Service A', learnable=True,
                   rules=[dict(id=i + 1, domain=d, match='exact', evidence='http', port=80)
                          for i, d in enumerate(domains)])
    service.update(change)
    return build(dict(namespace=4, version=version, services=[service], endpoints=[]))


def check(path, *reference, valid=True):
    args = [DAEMON, '--check-rules', path]
    if reference:
        args += ['--compatible-with', reference[0]]
    run = subprocess.run(args, capture_output=True, timeout=5)
    result = json.loads(run.stdout)
    assert run.returncode == (0 if valid else 1) and result['valid'] is valid, result
    if not valid:
        assert result == {'valid': False}
    return result


def variants(folder):
    def write(name, data):
        f = folder / name
        f.write_bytes(data)
        return f
    first = image(3, 'a.example')
    old = write('old', first)
    new = write('new', image(4, 'b.example', 'c.example'))
    assert check(old) == dict(valid=True, version=3, services=1, count=1, bytes=len(first))
    assert check(new, old) == dict(valid=True, version=4, services=1, count=2,
                                  bytes=new.stat().st_size)
    check(old, new)
    check(write('max', image(2147483647, 'a.example')))
    check(write('range', image(2147483648, 'a.example')), valid=False)
    check(write('short', first[:-1]), valid=False)
    corrupt = write('bad', first[:-1] + bytes([first[-1] ^ 1]))
    check(corrupt, valid=False)
    check(old, corrupt, valid=False)
    check(write('large', bytes((1 << 20) + 1)), valid=False)
    bare = write('bare', compile_index(LOCAL, [('a.example', EXACT, HTTP, 80, 1, 1)])[0])
    check(bare, valid=False)
    for change in [dict(id=1002), dict(name='B'), dict(category='Other'), dict(learnable=False)]:
        other = write('drift', image(5, 'd.example', **change))
        check(other)
        check(other, old, valid=False)
    check(folder / 'missing', valid=False)
    check(folder, valid=False)
    print('FLR verification passed for bounds, CRC, catalogue compatibility and bare DIDX rejection')
    return old, new, corrupt, other, bare


def live(folder, old, new, corrupt, other, bare):
    target = folder / 'active.flr'
    state = folder / 'state'
    status = state / 'status.json'
    records = state / 'records.json'
    target.symlink_to(old)
    with subprocess.Popen([DAEMON, '--state-dir', state, '--rules', target, '--learning',
                           '--http', '--profile', 'tiny']) as proc:
        try:
            started = wait_for(status, lambda s: bool(s.get('device_epoch')))
            assert started['rules'] == dict(version=3, count=1, generation=1, reload_error='')
            request_detail(state, 180)
            before = wait_for(status, lambda s: s.get('detail_left', 0) > 0)
            expiry = before['uptime'] + before['detail_left']

            def switch(path, generation, error=''):
                pending = folder / 'next'
                pending.symlink_to(path)
                pending.replace(target)
                proc.send_signal(signal.SIGHUP)
                current = wait_for(status, lambda s: s['rules']['generation'] == generation and
                                   s['rules']['reload_error'] == error)
                assert current['device_epoch'] == started['device_epoch']
                assert current['detail_epoch'] == before['detail_epoch']
                assert current['uptime'] + current['detail_left'] == expiry
                return current

            with socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM) as sender:
                sender.settimeout(3)

                def send(*rows):
                    send_events(sender, state / 'events.sock', rows)

                first = http_flow('a.example', cookie=10, born=10)
                second = http_flow('b.example', cookie=11, born=11)
                send(health(), *first)
                done = wait_for(status, lambda s: s['stats']['known'] == 1)
                assert (state / 'learn.txt').read_text().strip()
                for path, error in [(corrupt, 'invalid_image'), (other, 'incompatible_catalog'),
                                    (bare, 'invalid_image')]:
                    failed = switch(path, 1, error)
                    assert failed['rules']['version'] == 3 and failed['stats'] == done['stats']
                    assert failed['services'] == done['services']
                # A pending handshake finishes against the new rules. An old
                # connection's later meter must still use its original service.
                send(health(), second[0])
                swapped = switch(new, 2)
                assert swapped['rules'] == dict(version=4, count=2, generation=2, reload_error='')
                assert swapped['stats'] == done['stats'] and swapped['detail_count'] == 1
                assert not (state / 'learn.txt').read_bytes()
                meter = json.loads(first[-1])
                meter.update(up_bytes=300, down_bytes=600)
                send(*second[1:], json.dumps(meter), *http_flow('a.example', cookie=12, born=12))
                current = wait_for(status, lambda s: s['stats']['flows'] == 3)
                assert current['stats']['known'] == 2 and current['services'][0]['up_bytes'] == '425'
                assert [r['id'] for r in read_json(records)['rows']] == [0, 1001, 1001]
                assert switch(old, 3)['rules']['version'] == 3
                send(*http_flow('a.example', cookie=13, born=13))
                restored = wait_for(status, lambda s: s['stats']['flows'] == 4)
                assert restored['stats']['known'] == 3 and restored['detail_count'] == 4
                assert restored['stats']['accounted_up_bytes'] == '675'
                assert read_json(state / 'catalog.json')['services'][0]['name'] == 'Service A'
                assert switch(new, 4)['rules']['version'] == 4
        finally:
            proc.terminate()
            proc.wait(timeout=5)
            assert proc.returncode == 0, proc.returncode
    print('SIGHUP passed for invalid images, incompatible catalogue, active flows, expiry and rollback')


if __name__ == '__main__':
    scratch = PROJECT / '.local' if os.name == 'nt' else None
    if scratch:
        scratch.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=scratch) as tmp:
        files = variants(Path(tmp))
        if os.name != 'nt':
            live(Path(tmp), *files)
