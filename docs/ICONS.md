# Optional local artwork

FlowLoom r21 and r22 map 1,727 service IDs and 56 device brands to 1,753 distinct
local images. Game downloads can share the corresponding platform mark.
The built-in v19 and signed v20 catalogue use the same map.
The education-network mirror group uses the transparent 96 × 96 PNG from
[MirrorZ Help](https://help.mirrors.cernet.edu.cn/). Tsinghua and USTC retain
their own images. Rule updates leave installed artwork unchanged.

The public
[manifest](../tools/icon_sources.json) records source URLs, file names, sizes
and SHA-256 hashes. Sources include vendor sites, their CDNs and publishers'
app store listings. Additional marks come from
[2factorauth](licenses/twofactorauth.txt), [Simple Icons](https://github.com/simple-icons/simple-icons/tree/e191011f357a7db54f884b7aa33ccd4b6e50a490),
vendor GitHub profiles and cached site favicons. For SVG sources, cache the
original as `ID.svg`. The builder checks the original digest and renders a PNG
with resvg-py. A second digest pins the PNG. No SVG is installed. Original artwork and trademarks belong to their respective
owners. Review the relevant usage terms before downloading or distributing
artwork. The repository and public IPKs exclude these third-party files.

## Prepare on a trusted workstation

Use Python 3.9 or newer, Pillow for image checks and certifi for HTTPS
downloads. From the project root, run the following commands in a Python
environment of your choice.

```sh
python3 -m pip install Pillow certifi resvg-py==0.6.0
python3 tools/build_icons.py --check
python3 tools/install_icons.py --cache .local/icon-cache --download
```

The first check uses only the Python standard library. The installer runs
a dry run by default. Only `--download` fetches missing files. It requests
the complete manifest, independently of any router or browsing history.
It rejects changes to the expected size, hash, format or dimensions. If a
vendor replaces an image, review the source before updating the manifest.
The build tool accepts a previously verified cache for offline use.

```sh
python3 tools/build_icons.py --check --cache .local/icon-cache
python3 tools/build_icons.py --cache .local/icon-cache --output .local/logos
```

The optional output directory can be used for an offline browser test. Keep
the cache and output outside the UI source tree. The OpenWrt recipe refuses
to package an existing `ui/htdocs/luci-static/resources/flowloom/logos` path.

## Install on a router

On a router with limited flash, skip the optional artwork pack. Recognition,
traffic totals and the service list work without it. LuCI can use matching
firmware icons for 57 applications and shows placeholders for missing images.
An existing r17 or r18 pack can stay in place until there is room to upgrade.

Check free space with `df -k /tmp /overlay` on a standard OpenWrt installation.
The installer stages the **full pack** even when adding files to an older
version. The transfer and staging areas are in use at the same time.

| Space used by the r21/r22 pack | Bytes |
| --- | ---: |
| Tar archive in `/tmp` during the transfer | 11,929,600 |
| 1,753 staged images on the writable overlay | 10,415,993 |
| Additional image data retained after upgrading a complete r17 pack | 7,630,478 |
| Additional image data retained after upgrading a complete r18 pack | 6,027,414 |
| Additional image data retained after upgrading r19 or r20 | 6,022,250 |

The overlay also needs space for directory entries, checksum lists and
filesystem overhead. For example, rounding each image up to a 4 KiB block
gives 14,938,112 bytes before metadata. Actual allocation depends on the
filesystem. Leave headroom for the router's other services, especially
when `/tmp` uses RAM. If both paths share a filesystem, budget for both.

Install `luci-app-flowloom` first. Use a trusted OpenSSH host alias or plain
`[user@]hostname` and verify its host key independently in advance. The
installer requires `StrictHostKeyChecking=yes`. Configure the port, key and
any IPv6 address in the workstation's SSH configuration. The remote account
needs write access to `/www/luci-static/resources/flowloom`. The router needs
a POSIX shell, `mktemp`, `dd`, `tar`, `sha256sum` with checksum-file support and
ordinary file utilities. An upgrade also needs hard links in the target
filesystem and a shell supporting `test file1 -ef file2`.

```sh
python3 tools/install_icons.py --cache .local/icon-cache --apply --host root@router
```

The SSH command stays short even on routers with a small command limit.
The router reads the installer from the start of the stream and verifies
its SHA-256 before running it. The installer verifies the following tar
archive before unpacking and checks each extracted file. It writes the `.installed`
marker in staging and publishes the verified directory with a rename. The
only target is `/www/luci-static/resources/flowloom/logos`. A missing or empty
directory is eligible for installation. An identical complete pack is a
no-op. Upgrading a complete r19 or r20 pack adds 1,378 images.
The r17 and r18 packs also require additions from previous revisions.
The installer links only
missing additions into the verified directory and removes the staging area.
An older installation may also retain five previous filenames as fallbacks,
giving 1,758 images in total. The empty `.installed` marker is excluded from
these counts.

The installer accepts a verified base pack with any subset of the known
additions. It rolls back interrupted additions when possible and refuses
symlinks, unrelated files, incomplete base packs and unrecognized versions.
It never removes an existing nonempty pack. A connection
loss after publication can leave the new pack in place. Check the result and
retry the same command when necessary. If the process was killed, verify that
no installer is running before clearing any stale `.flowloom-icon-install`
lock or staging files.

For any other version change, prepare the replacement on the workstation first.
Back up the existing `logos` directory, including `.installed`, and move it
to a separate unused path outside the web root. Re-run the installer. To
restore the previous pack, move the new directory aside and put the backup
back under its original name. The IPK does not manage or remove these files.
This operation requires no service restart, routing change or ACL change.

## Verify locally

Run `ubus call flowloom catalog` on the router. The `official_icons` field
becomes true when the readable `.installed` marker is present. Reload the LuCI
page after installing or changing a pack. If a previous release is still
cached, use a hard refresh. All image requests stay on the router.

A configured local override takes precedence over the optional originals.
QQ, DeepSeek, WPS, Microsoft Teams and Gemini use new official images with
transparent backgrounds. The old filenames work as fallbacks if the router
still has the previous pack. The browser hides the placeholder after a
successful load. Original image backgrounds, including opaque artwork, stay
intact. Signal has a blue backing for a white symbol. Seven dark symbols use a
subtle edge shadow in dark mode. No file is recolored or edited.

If an original is missing, 57 application mappings can use matching installed
firmware resources below `mwbehav/app` or `mwbehav/icons`. Other applications
keep a neutral placeholder. Devices keep their type icon when a local brand
file is unavailable. No logo is inferred from a similar name, domain or
category. A loaded image keeps the same footprint as its placeholder.

The offline tests use synthetic files and no SSH server. The optional
browser check requires Playwright Core, Chrome or Chromium and a verified
`.local/logos` directory. It intercepts requests locally and checks image
decoding, layout, both themes and missing-file fallback.

```sh
python3 -B -S ui/tests/install_icons_test.py
node ui/tests/icons_test.js
# Optional
node ui/tests/icons_browser.js
# Optional comparison against an existing previous pack, requires Pillow
python3 -B ui/tests/icon_audit.py --previous .local/old-logos --current .local/logos --output .local/icons.csv
```

The audit checks pinned digests and reports how many original application
images have more than 2% of their pixels at alpha below 220. This diagnostic
counts transparent corners as well as cutouts. It does not certify what a
background looks like. Inspect both browser themes for that.
