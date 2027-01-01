// SPDX-License-Identifier: GPL-2.0-only
// Offline arithmetic, device identity and the exact switch-counter ABI.
#define main flowloom_wan_main
#include "../../app/flowloom_wan.c"
#undef main
#include <assert.h>

static bool parse(char *str, struct sample *s)
{
    FILE *f = fmemopen(str, strlen(str), "r");
    assert(f);
    bool ok = parse_ports(f, s);
    fclose(f);
    return ok;
}

int main(void)
{
    setenv("TZ", "CST-8", 1);
    tzset();
    struct meter m = {0};
    struct sample s = {0};
    assert(!parse("port /etc/foo 5\nend 0\n", &s));
    assert(!parse("port p 5\nport q 5\nend 0\n", &s));
    assert(!parse("port p 5\n", &s));
    assert(parse("port eth1 3\nport lan4 7\nend 0\n", &s));
    assert(s.n == 2 && !s.missing);
    unsigned char names[4][ETH_GSTRING_LEN] = {"tx_bytes","rx_bytes","TxBytes","RxBytes"};
    assert(counter(&names[0][0], 4, "TxBytes") == 2);
    assert(counter(&names[0][0], 4, "RxBytes") == 3);
    assert(counter(&names[0][0], 2, "TxBytes") == -1);
    memcpy(names[0], names[2], ETH_GSTRING_LEN);
    assert(counter(&names[0][0], 4, "TxBytes") == -1);
    struct reading *eth = &s.ports[0], *lan = &s.ports[1];
    eth->source = NETDEV;
    lan->source = SWITCH;
    eth->raw = (struct bytes){9007199254740993ULL, 300};
    lan->raw = (struct bytes){1000, 3000};
    time_t midnight = 1798732800; // Jan 1, 2027, 00:00 UTC+8
    advance(&m, &s, midnight - 60, 30);
    assert(!m.valid && m.partial && m.degraded && !m.gaps);
    ++eth->raw.up;
    lan->raw.down += 5;
    advance(&m, &s, midnight - 30, 60);
    assert(m.valid && m.day.up == 1 && m.day.down == 5 && !m.gaps);
    eth->raw.up += 10;
    lan->raw.down += 7;
    advance(&m, &s, midnight, 90);
    assert(!m.valid && !m.partial && !m.gaps && !strcmp(m.date, "2027-01-01"));
    assert(m.day_since == midnight && m.since == midnight - 60);
    assert(m.lifetime.up == 11 && m.lifetime.down == 12);
    eth->raw.up += 2;
    lan->raw.down += 3;
    advance(&m, &s, midnight + 30, 120);
    assert(m.valid && m.day.up == 2 && m.day.down == 3);
    eth->raw.up = 0;
    lan->raw.down += 1;
    advance(&m, &s, midnight + 60, 150);
    assert(m.partial && m.valid && m.gaps == 1 && m.day.up == 2 && m.day.down == 4);
    advance(&m, &s, midnight + 90, 180);
    eth->index = 13;
    eth->raw.up = 5000;
    lan->source = NETDEV;
    lan->raw.down += 5000;
    advance(&m, &s, midnight + 120, 210);
    assert(!m.valid && m.gaps == 2 && m.day.up == 2 && m.day.down == 4);
    s.n = 1;
    advance(&m, &s, midnight + 150, 240);
    ++eth->raw.down;
    advance(&m, &s, midnight + 180, 270);
    assert(m.valid && m.day.down == 5 && m.n == 2);
    s.n = 2;
    ++lan->raw.down;
    advance(&m, &s, midnight + 210, 300);
    assert(m.day.down == 5);
    ++lan->raw.down;
    advance(&m, &s, midnight + 240, 330);
    assert(m.day.down == 6);
    ++lan->raw.down;
    advance(&m, &s, midnight + 3000, 360);
    assert(!m.valid && m.day.down == 6);
    ++lan->raw.down;
    advance(&m, &s, midnight + 3090, 450);
    assert(!m.valid && m.day.down == 6);
    advance(&m, &s, midnight + 3120, 480);
    assert(m.valid && m.day.down == 6);
    m.lifetime.down = UINT64_MAX;
    ++lan->raw.down;
    advance(&m, &s, midnight + 3150, 510);
    assert(m.overflow && !m.valid);
    struct meter no = {0};
    advance(&no, &(struct sample){0}, midnight, 1);
    assert(!no.valid && !no.day_since);
    printf("Physical WAN meter tests passed, persistent counters %zu bytes\n", sizeof(m) + sizeof(s));
    return 0;
}
