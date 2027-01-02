#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-only
"""Reproducible alpha-channel audit. Reads verified artwork without modifying it."""
import argparse
import csv
import hashlib
import json
from pathlib import Path
import sys

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "tools"))
import build_icons


def measure(folder, row):
    path = folder / row["file"]
    if hashlib.sha256(path.read_bytes()).hexdigest() != row.get("raster_sha256", row["sha256"]):
        raise ValueError(f"check the pinned original for {path.name}")
    with Image.open(path) as image:
        alpha = image.convert("RGBA").getchannel("A").histogram()
        return sum(alpha[:220]) / sum(alpha)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--current", type=Path, required=True, help="verified local image pack")
    parser.add_argument("--previous", type=Path, required=True, help="previous local image pack")
    parser.add_argument("--output", type=Path, required=True, help="write the audit to this CSV")
    args = parser.parse_args()
    manifest = json.loads(build_icons.MANIFEST.read_text(encoding="utf-8"))
    files = build_icons.sources(manifest)
    data = []
    for app in manifest["apps"]:
        if app.get("added") or "shared" in app:
            after = measure(args.current, files[app["file"]])
            data.append([app["id"], app["name"], "", app["file"], "", f"{after:.3%}",
                         None, after > 0.02, "New service"])
            continue
        old = app.get("previous", app)
        before, after = measure(args.previous, old), measure(args.current, app)
        reason = ("Official replacement" if "previous" in app else
                  "Original transparent artwork" if after > 0.02 else
                  "Original background retained")
        if app["id"] == 1124:
            reason += " (white symbol on blue backing)"
        if app["id"] in (1001, 1019, 1079, 2002):
            reason += " (edge contrast in dark mode)"
        data.append([app["id"], app["name"], old["file"], app["file"],
                     f"{before:.3%}", f"{after:.3%}", before > 0.02, after > 0.02, reason])
    with args.output.open("w", encoding="utf-8-sig", newline="") as dest:
        writer = csv.writer(dest)
        writer.writerow(["ID", "Name", "Previous", "Current", "Previous alpha < 220",
                         "Current alpha < 220", "Previous above 2%", "Current above 2%", "Display"])
        writer.writerows(data)
    print(f"{len(data)} apps, {sum(bool(x[2]) and x[2] != x[3] for x in data)} replacements, "
          f"{sum(not x[2] for x in data)} additions. "
          f"Above 2% transparent pixels (alpha < 220): {sum(bool(x[6]) for x in data)} -> {sum(x[7] for x in data)}.")


if __name__ == "__main__":
    main()
