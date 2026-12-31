# SPDX-License-Identifier: GPL-2.0-only
"""Portable DIDX v1 compiler. Input clauses use normalized ASCII label boundaries."""
import re
import struct
import zlib
from collections import defaultdict

EXACT, CHILD = 1, 2
TLS, HTTP, BOTH = 1, 2, 3
LOCAL, FLOWLOOM = 3, 4
U32 = 0xFFFFFFFF
HEADER = struct.Struct("<4s15I")
ENTRY = struct.Struct("<IIHBB")
CLAUSE = struct.Struct("<IIHBB")
SLOT = struct.Struct("<II")
MAX_PROBE = 16
MAX_RULES = 1_000_000
MAX_SIZE = 64 << 20
LABEL = re.compile(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def canonical_name(host):
    require(isinstance(host, str) and host.isascii(), "use ASCII or an IDNA A-label")
    host = host.lower().removesuffix(".")
    labels = host.split(".")
    require(0 < len(host) <= 253 and len(labels) >= 2 and all(LABEL.fullmatch(x) for x in labels),
            "invalid host or label")
    tld = labels[-1]
    require((len(tld) >= 2 and tld.isalpha()) or (tld.startswith("xn--") and len(tld) > 4),
            "unsupported last label")
    return host


def hash_name(name):
    value = 2166136261
    for char in reversed(name):
        value = ((value ^ char) * 16777619) & U32
    return value ^ (value >> 16)


def directory(names):
    # Build once. Grow the table instead of accepting a longer probe chain.
    capacity = 1 << ((len(names) * 3 + 1) // 2 - 1).bit_length()
    hashes = [hash_name(name) for name in names]
    while capacity <= 1 << 22:
        mask = capacity - 1
        slots = [None] * capacity
        longest = 0
        for index, hashed in enumerate(hashes):
            distance = 0
            pos = hashed & mask
            while slots[pos] is not None:
                old_hash, old_index = slots[pos]
                old_distance = (pos - old_hash) & mask
                if old_distance < distance:
                    slots[pos] = (hashed, index)
                    hashed, index = old_hash, old_index
                    longest = max(longest, distance + 1)
                    distance = old_distance
                distance += 1
                if distance >= MAX_PROBE:
                    break
                pos = (pos + 1) & mask
            if distance >= MAX_PROBE:
                break
            slots[pos] = (hashed, index)
            longest = max(longest, distance + 1)
        else:
            data = b"".join(SLOT.pack(s[0], s[1] + 1) if s else bytes(SLOT.size) for s in slots)
            return capacity, longest, data
        capacity *= 2
    raise ValueError("excessive probe chain")


def compile_index(space, clauses):
    """clauses: (host, kind, evidence, port, service_id, rule_id) tuples."""
    require(space in (LOCAL, FLOWLOOM), "unsupported namespace")
    require(0 < len(clauses) <= MAX_RULES, "invalid rule count")
    groups = defaultdict(list)
    rule_ids = set()
    for host, kind, evidence, port, service, rule_id in clauses:
        require(kind in (EXACT, CHILD) and evidence in (TLS, HTTP, BOTH), "unknown clause type")
        require(0 <= port <= 65535 and 0 < service <= U32, "invalid port or service ID")
        require(0 < rule_id <= U32 and rule_id not in rule_ids, "invalid or duplicate rule ID")
        rule_ids.add(rule_id)
        groups[canonical_name(host).encode("ascii")].append((service, rule_id, port, evidence, kind))

    names = sorted(groups)
    capacity, probes, slots = directory(names)
    records, entries, pool = bytearray(), bytearray(), bytearray()
    order = []
    children = 0
    for name in names:
        group = sorted(groups[name])
        require(len(group) <= 32, "more than 32 clauses for one domain")
        flags = 0
        start = len(order)
        for clause in group:
            flags |= clause[-1]
            children += clause[-1] == CHILD
            order.append(clause[1])
            records.extend(CLAUSE.pack(*clause))
        entries.extend(ENTRY.pack(len(pool), start, len(group), len(name), flags))
        pool.extend(name)
    entry_offset = HEADER.size
    slot_offset = entry_offset + len(entries)
    clause_offset = slot_offset + len(slots)
    pool_offset = clause_offset + len(records)
    size = pool_offset + len(pool)
    require(size <= MAX_SIZE, "index too large")
    image = bytearray(HEADER.pack(b"DIDX", 1, size, space, len(names), capacity, len(order),
                                  children, entry_offset, slot_offset, clause_offset, pool_offset,
                                  len(pool), probes, 0, 0))
    image.extend(entries)
    image.extend(slots)
    image.extend(records)
    image.extend(pool)
    struct.pack_into("<I", image, 60, zlib.crc32(image))
    return bytes(image), order
