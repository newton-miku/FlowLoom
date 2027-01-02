#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Owner-only device/application history, visit cursors and L0 time filters."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time

from pages import BINARY, daemon, flow
from samples import http_flow, tls_record_split_flow
from socket_integration import request_detail, wait_for


def rpc(state, operation, fields, error=None):
    raw = ("\n".join(map(str, fields)) + "\n").encode("ascii")
    result = subprocess.check_output([BINARY, "--" + operation, "--state-dir", state],
                                     input=raw, timeout=5)
    assert 0 < len(result) <= 65536
    reply = json.loads(result)
    if error:
        assert reply == {"ok": False, "error": error}, reply
    else:
        assert reply["ok"] and reply["epoch"], reply
    return reply


def history(state, period="7d", since=0, until=0, scope="all", ids="", clients="",
            cursor=None, error=None):
    fields = [period, since, until, scope, ids, clients]
    if cursor is not None:
        fields.append(cursor)
    res = rpc(state, "history" if cursor is None else "visits", fields, error)
    if error:
        return
    assert [res[k] for k in ("period", "scope", "ids", "clients")] == [period, scope, ids, clients]
    if period == "hours":
        assert res["since"] == since and res["until"] == until
    if cursor is None:
        for key in ("up", "down", "flows"):
            assert sum(int(r[key]) for r in res["rows"]) == int(res["total"][key])
            assert sum(int(r[key]) for r in res["services"]) == int(res["total"][key])
        assert all(res["since"] <= r["hour"] <= r["first"] <= r["last"] < res["until"]
                   and r["last"] < r["hour"] + 3600 for r in res["rows"])
    else:
        assert len(res["rows"]) <= 32
        assert all(res["since"] <= r["last"] < res["until"] for r in res["rows"])
    return res


def check_history(state):
    status = state / "status.json"
    with daemon(state, "--http", "--detail-rows", "256") as (send, _):
        history(state, error="expired")
        history(state, cursor="", error="expired")
        request_detail(state, 180)
        start = wait_for(status, lambda s: s["detail_left"] > 0)
        assert start["history"]["enabled"] and start["history"]["capacity"] >= 512
        assert not history(state)["rows"] and not history(state, cursor="")["rows"]
        known = http_flow("api.github.com", cookie=410, born=410)
        tls = tls_record_split_flow("unlisted.example", cookie=411, born=411)
        unknown = http_flow("example.invalid", cookie=412, born=412, client="2001:db8::1",
                            dst="2001:db8::2")
        bad = http_flow("conflict.example", cookie=413, born=413, conflict=True)
        send(known + known[-2:] + tls + unknown + bad + [flow(2, dst="223.5.5.5",
                                                               client="192.0.2.11")])
        current = wait_for(status, lambda s: s["detail_count"] == 5)
        all_rows = history(state)
        assert all_rows["epoch"] == start["detail_epoch"]
        assert all_rows["total"]["flows"] == "5" and all_rows["partial"]
        for key in ("up", "down"):
            assert all_rows["total"][key] == current["stats"]["accounted_" + key + "_bytes"]
        assert all_rows["detail_from"] == all_rows["total"]["first"]
        assert all_rows["detail_until"] == all_rows["total"]["last"] + 1
        assert all_rows["until"] - all_rows["since"] == 168 * 3600
        day = history(state, "24h")
        assert day["until"] - day["since"] == 24 * 3600
        today = history(state, "today")
        assert (today["since"] + 8 * 3600) % 86400 == 0
        assert 3600 <= today["until"] - today["since"] <= 86400
        assert history(state, scope="unknown")["total"]["flows"] == "3"
        assert history(state, scope="known", ids="2002,1001")["total"]["flows"] == "2"
        assert history(state, clients="192.0.2.10,2001:db8::1")["total"]["flows"] == "4"
        filtered = history(state, clients="192.0.2.10", scope="known", ids="1001")
        assert [r["id"] for r in filtered["services"]] == [1001]
        assert [r["client"] for r in filtered["clients_rank"]] == ["192.0.2.10"]
        assert filtered["total"]["up"] == "125" and filtered["total"]["down"] == "240"
        for args in (dict(ids="999999"), dict(clients="192.0.2.99"),
                     dict(scope="unknown", ids="1001"), dict(ids="2002", clients="192.0.2.10")):
            empty = history(state, **args)
            assert not empty["clients_rank"] and not empty["rows"] and not empty["services"]
            assert empty["total"]["flows"] == "0"
            assert not history(state, cursor="", **args)["rows"]
        visits = history(state, cursor="")
        assert [r["host"] for r in visits["rows"]] == ["example.invalid", "unlisted.example", "api.github.com"]
        assert [r["evidence"] for r in visits["rows"]] == ["http_host", "tls_sni", "http_host"]
        assert not visits["next"] and not visits["gap"]
        assert [r["host"] for r in history(state, cursor="", scope="known")["rows"]] == ["api.github.com"]
        hour = all_rows["rows"][0]["hour"]
        assert history(state, "hours", hour, hour+3600)["rows"] == all_rows["rows"][:1]
        old = history(state, "hours", hour-3600, hour)
        assert old["rows"] == [] and old["partial"]
        for kw in (dict(period="tomorrow"), dict(since=hour), dict(scope="invalid"),
                   dict(period="hours", since=hour+1, until=hour+3600), dict(ids="0"),
                   dict(period="hours", since=hour-604800, until=hour+3600),
                   dict(period="hours", since=hour, until=hour+7200), dict(clients="bad"),
                   dict(period="hours", since=hour, until=hour), dict(clients="192.0.2.10@4")):
            history(state, error="invalid", **kw)
        base = ["", 1, "all", "", "", ""]
        first = all_rows["total"]["first"]
        last = all_rows["total"]["last"]
        assert not rpc(state, "records-page", base + [first-1, first])["rows"]
        page = rpc(state, "records-page", base + [first, last+1])
        assert len(page["rows"]) == 1 and page["next"] and "hours" not in page
        more = [page["next"]] + base[1:]
        assert rpc(state, "records-page", more + [first, last+1])["rows"]
        rpc(state, "records-page", more + [first-1, last+1], "invalid")
        for args in ([0, last], [first, 0], [first], [first, first], [first, first+604801]):
            rpc(state, "records-page", base + args, "invalid")
        send([flow(i) for i in range(10, 280)])
        wait_for(status, lambda s: s["stats"]["flows"] == 275)
        assert history(state)["total"]["flows"] == "275"
        assert len(history(state, cursor="")["rows"]) == 3
        assert not rpc(state, "records-page", ["", 64, "known", "", "", ""])["rows"]
        before = history(state, ids="1001")
        send([json.dumps(dict(json.loads(known[-1]), up_bytes=12345, down_bytes=67890))])
        wait_for(status, lambda s: int(s["stats"]["accounted_up_bytes"]) > 49000)
        after = history(state, ids="1001")
        assert before["total"]["flows"] == after["total"]["flows"] == "1"
        assert after["total"]["down"] == "67890" and after["total"]["up"] == "12345"
    print("Hourly device, service, scope, L0 time, late meter and independent host evidence passed")


def check_visits(state):
    status = state / "status.json"
    with daemon(state, "--http", "--detail-rows", "256") as (send, _):
        request_detail(state, 120)
        start = wait_for(status, lambda s: s["detail_left"] > 0)
        capacity = start["history"]["visit_capacity"]
        names = capacity * 32 // 253

        def hostname(i):
            return ".".join([str(i).zfill(8) + "a"*55, "b"*63, "c"*63, "d"*61])

        def send_to(lo, hi):
            send(line for i in range(lo, hi+1)
                 for line in http_flow(hostname(i), cookie=i, born=i, sport=40100+i))
            wait_for(status, lambda s: s["stats"]["flows"] == hi)

        send_to(1, names+5)
        page = history(state, cursor="")
        assert page["total"] == names and page["evicted"] == 5 and not page["gap"]
        assert page["partial"]
        # On the minimum tier only 16 maximum-length hosts fit. Use short
        # hosts for the cursor test on that tier.
        top = names+5
        if names < 40:
            send(line for i in range(top+1, top+65)
                 for line in http_flow("short.example", cookie=i, born=i))
            top += 64
            wait_for(status, lambda s: s["stats"]["flows"] == top)
            page = history(state, cursor="")
        assert page["next"]
        cursor = page["next"]
        history(state, cursor=cursor, clients="192.0.2.11", error="invalid")
        send_to(top+1, top+3)
        more = history(state, cursor=cursor)
        assert more["gap"]
        rows = more["rows"]
        while more["next"]:
            more = history(state, cursor=more["next"])
            rows.extend(more["rows"])
        seqs = [int(row["seq"]) for row in rows]
        assert seqs and seqs == sorted(set(seqs), reverse=True) and max(seqs) < top-31
        for row in rows:
            assert row["host"] in (hostname(int(row["seq"])), "short.example")
        send_to(top+4, top+names+5)
        dropped = history(state, cursor=cursor)
        assert dropped["gap"] and not dropped["rows"] and not dropped["next"]
        request_detail(state, 0)
        history(state, cursor="", error="expired")
        wait_for(status, lambda s: not s["history"]["enabled"])
        request_detail(state, 3)
        restarted = wait_for(status, lambda s: s["detail_left"])
        assert restarted["detail_epoch"] != start["detail_epoch"]
        history(state, cursor=cursor, error="expired")
        assert not history(state)["rows"] and not history(state, cursor="")["rows"]
        wait_for(status, lambda s: not s["detail_left"])
        history(state, error="expired")
        history(state, cursor="", error="expired")
    print("Visit string pool, stable pagination, gap, lease stop, renewal and expiry passed")


def check_interfaces(state):
    with daemon(state, "--interface", "lan,iot", "--http") as (send, _):
        request_detail(state, 45)
        wait_for(state/"status.json", lambda s: s["detail_left"])
        send(json.dumps(dict(json.loads(line), ifindex=link)) for link in (4, 5)
             for line in http_flow("api.github.com", cookie=5, born=5))
        send([flow(8, ifindex=4, client="fe80::1", dst="2001:db8::2")])
        wait_for(state/"status.json", lambda s: s["detail_count"] == 3)
        res = history(state, clients="192.0.2.10@4,fe80::1@4")
        assert res["total"]["flows"] == "2" and len(res["clients_rank"]) == 2
        assert [r["ifindex"] for r in history(state, cursor="", clients="192.0.2.10@5")["rows"]] == [5]
        assert not history(state, clients="192.0.2.10@6")["rows"]
        history(state, clients="192.0.2.10", error="invalid")
    print("History interface-qualified IPv4 and IPv6 filters passed")


if __name__ == "__main__":
    os.environ["TZ"] = "CST-8"
    with tempfile.TemporaryDirectory(prefix="fl-history-") as directory:
        root = Path(directory)
        check_history(root/"history")
        check_visits(root/"visits")
        check_interfaces(root/"interfaces")
