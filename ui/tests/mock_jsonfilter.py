#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Offline stand-in for the two OpenWrt jsonfilter options used by rpcd."""
import json
import sys


def main():
    data = json.load(sys.stdin.buffer)
    options = sys.argv[1:]
    names = {bool: "boolean", int: "int", float: "double", str: "string",
             list: "array", dict: "object", type(None): "null"}
    assert len(options) == 4 and options[0] == "-t" and options[2] == "-e"
    assert options[1] == options[3] and options[1].startswith("@.")
    field = options[1][2:]
    if not isinstance(data, dict) or field not in data:
        return 1
    value = data[field]
    if value is None:
        print("null")
        return 1
    # Match jsonfilter's C-string output and its extra LF after each value.
    text = value.split("\0")[0] if isinstance(value, str) else json.dumps(value)
    sys.stdout.buffer.write(f"{names[type(value)]}\n{text}\n".encode("utf-8"))
    return 0


if __name__ == "__main__":
    sys.exit(main())
