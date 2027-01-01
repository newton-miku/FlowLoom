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
    assert options and len(options) % 2 == 0
    # OpenWrt emits matches in option order. Each missing expression fails
    # the batch but does not suppress output for other expressions.
    failed = False
    for action, pattern in zip(options[::2], options[1::2]):
        assert action in ("-t", "-e") and pattern.startswith("@.")
        value = data
        for field in pattern[2:].split("."):
            if not isinstance(value, dict) or field not in value:
                failed = True
                break
            value = value[field]
        else:
            if action == "-t":
                text = names[type(value)]
            elif value is None:
                failed = True
                continue
            else:
                text = value.split("\0")[0] if isinstance(value, str) else json.dumps(value)
            sys.stdout.buffer.write((text + "\n").encode("utf-8"))
    return int(failed)


if __name__ == "__main__":
    sys.exit(main())
