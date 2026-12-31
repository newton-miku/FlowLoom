#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Compile FlowLoom's service catalogue, exact endpoints and host index into one FLR."""
import ipaddress
import json
import os
from pathlib import Path
import struct
import sys
import tempfile
import zlib

from index import (CHILD, EXACT, FLOWLOOM, HEADER, HTTP, MAX_RULES, MAX_SIZE, TLS,
                   U32, canonical_name, compile_index, require)

MAX_INPUT = 64 << 20
MAX_SERVICES = 4096
MAX_ENDPOINTS = 4096
SERVICE = struct.Struct("<IBBBx64s32s")
ENDPOINT = struct.Struct("<20sII")
KIND = {"exact": EXACT, "subdomains": CHILD}
EVIDENCE = {"tls": TLS, "http": HTTP}
PROTO = {"tcp": 6, "udp": 17}


def unique_pairs(pairs):
    obj = dict(pairs)
    require(len(obj) == len(pairs), "duplicate JSON key")
    return obj


def keys(obj, expected):
    require(isinstance(obj, dict) and obj.keys() == set(expected.split()),
            f"expected exactly these fields: {expected}")


def integer(value, name, high=U32):
    require(type(value) is int and 1 <= value <= high, f"invalid {name}")
    return value


def text(value, limit):
    require(isinstance(value, str) and value and value.strip(" ") == value,
            "empty metadata or surrounding spaces")
    require(all(ord(c) >= 32 and not 127 <= ord(c) <= 159 for c in value),
            "control character in metadata")
    encoded = value.encode("utf-8")
    require(len(encoded) < limit, f"metadata must be less than {limit} bytes")
    return encoded


def decode(raw):
    require(len(raw) <= MAX_INPUT, "JSON input exceeds 64 MiB")
    return json.loads(raw.decode("utf-8"), object_pairs_hook=unique_pairs)


def build(obj):
    keys(obj, "version namespace services endpoints")
    version = integer(obj["version"], "version")
    require(integer(obj["namespace"], "namespace") == FLOWLOOM, "unexpected namespace")
    require(isinstance(obj["services"], list) and 0 < len(obj["services"]) <= MAX_SERVICES,
            "invalid service count")
    require(isinstance(obj["endpoints"], list) and len(obj["endpoints"]) <= MAX_ENDPOINTS,
            "invalid endpoint count")
    services, endpoints, clauses = {}, {}, []
    for row in obj["services"]:
        keys(row, "id name category learnable rules")
        sid = integer(row["id"], "service ID")
        require(sid not in services, "duplicate service ID")
        name, category = text(row["name"], 64), text(row["category"], 32)
        require(type(row["learnable"]) is bool, "learnable must be a boolean")
        services[sid] = SERVICE.pack(sid, row["learnable"], len(name), len(category), name, category)
        require(isinstance(row["rules"], list), "rules must be an array")
        seen = set()
        for clause in row["rules"]:
            keys(clause, "id domain match evidence port")
            rid = integer(clause["id"], "rule ID")
            name = canonical_name(clause["domain"])
            port = integer(clause["port"], "port", 65535)
            require(isinstance(clause["match"], str) and clause["match"] in KIND, "invalid kind")
            require(isinstance(clause["evidence"], str) and clause["evidence"] in EVIDENCE,
                    "specify either tls or http for each clause")
            key = (name, KIND[clause["match"]], EVIDENCE[clause["evidence"]], port)
            require(key not in seen, "duplicate clause within one service")
            seen.add(key)
            clauses.append((*key, sid, rid))
    for row in obj["endpoints"]:
        keys(row, "id address protocol port service")
        rid = integer(row["id"], "rule ID")
        sid = integer(row["service"], "service ID")
        require(sid in services, "unknown endpoint service")
        require(isinstance(row["address"], str) and "%" not in row["address"],
                "expected an unscoped IP literal")
        address = ipaddress.ip_address(row["address"])
        require(isinstance(row["protocol"], str) and row["protocol"] in PROTO,
                "protocol must be tcp or udp")
        port = integer(row["port"], "port", 65535)
        key = struct.pack(">BBH16s", address.version, PROTO[row["protocol"]], port, address.packed)
        require(key not in endpoints, "ambiguous or duplicate endpoint")
        endpoints[key] = (sid, rid)

    require(0 < len(clauses) + len(endpoints) <= MAX_RULES, "invalid rule count")
    # An endpoint-only FLR omits the inner DIDX instead of widening a dummy rule.
    index, ids = compile_index(FLOWLOOM, clauses) if clauses else (b"", [])
    catalog = b"".join(services[sid] for sid in sorted(services))
    endpoint_records = bytearray()
    for key in sorted(endpoints):
        sid, rid = endpoints[key]
        endpoint_records.extend(ENDPOINT.pack(key, sid, rid))
        ids.append(rid)
    require(len(set(ids)) == len(ids), "duplicate rule ID")
    # Sorted references let the loader verify global uniqueness in O(n), no heap.
    order = b"".join(struct.pack("<I", i) for i in sorted(range(len(ids)), key=ids.__getitem__))
    service_offset = HEADER.size
    endpoint_offset = service_offset + len(catalog)
    index_offset = endpoint_offset + len(endpoint_records) + len(order)
    size = index_offset + len(index)
    require(size <= MAX_SIZE, "archive exceeds 64 MiB")
    image = bytearray(HEADER.pack(b"FLR1", 1, size, FLOWLOOM, len(services), len(endpoints),
                                  len(clauses), service_offset, endpoint_offset, index_offset,
                                  len(index), SERVICE.size, ENDPOINT.size, version, 0, 0))
    image.extend(catalog)
    image.extend(endpoint_records)
    image.extend(order)
    image.extend(index)
    struct.pack_into("<I", image, 60, zlib.crc32(image))
    return bytes(image)


def publish(output, image):
    output.parent.mkdir(parents=True, exist_ok=True)
    # Never truncate an existing mapping. Publish a complete, durable new file.
    descriptor, path = tempfile.mkstemp(dir=output.parent, prefix=output.name + ".")
    try:
        with os.fdopen(descriptor, "wb") as stream:
            stream.write(image)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(path, output)
    finally:
        Path(path).unlink(missing_ok=True)


def main():
    if len(sys.argv) != 3:
        raise SystemExit("usage: rulec.py INPUT.json OUTPUT.flr")
    source, output = map(Path, sys.argv[1:])
    require(source.resolve() != output.resolve(), "input and output must be different")
    with source.open("rb") as stream:
        image = build(decode(stream.read(MAX_INPUT + 1)))
    publish(output, image)
    _, _, size, _, services, endpoints, domains, *rest = HEADER.unpack_from(image)
    print(f"{output} {size} bytes services={services} domain_rules={domains} endpoints={endpoints}")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, TypeError, RecursionError) as exc:
        raise SystemExit(f"rulec: {exc}") from None
