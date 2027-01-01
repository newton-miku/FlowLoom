# Optional local artwork

FlowLoom resolves 189 application names and 56 device brands to 241 distinct
original images. Four brands reuse their application icon. The public
[manifest](../tools/icon_sources.json) records source URLs, file names, sizes
and SHA-256 hashes. Sources include vendor sites, their CDNs and publishers'
app store listings. Original artwork and trademarks belong to their respective
owners. Review the relevant usage terms before downloading or distributing
artwork. The repository and public IPKs exclude these third-party files.

## Prepare on a trusted workstation

Use Python 3.9 or newer, Pillow for image checks and certifi for HTTPS
downloads. From the project root, run the following commands in a Python
environment of your choice.

```sh
python3 -m pip install Pillow certifi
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

Install `luci-app-flowloom` first. Use a trusted OpenSSH host alias or plain
`[user@]hostname` and verify its host key independently in advance. The
installer requires `StrictHostKeyChecking=yes`. Configure the port, key and
any IPv6 address in the workstation's SSH configuration. The remote account
needs write access to `/www/luci-static/resources/flowloom`. The router needs
a POSIX shell, `mktemp`, `tar`, `sha256sum` with checksum-file support and
ordinary file utilities. An upgrade also needs hard links in the target
filesystem and a shell supporting `test file1 -ef file2`. Allow 3.1 MB in
`/tmp` for the full transfer and another 2.8 MB plus filesystem overhead for
the staged originals on the writable overlay, even for an upgrade.

```sh
python3 tools/install_icons.py --cache .local/icon-cache --apply --host root@router
```

The installer sends a deterministic tar stream, verifies the entire transfer
before unpacking and checks each extracted file. It writes the `.installed`
marker in staging and publishes the verified directory with a rename. The
only target is `/www/luci-static/resources/flowloom/logos`. A missing or empty
directory is eligible for installation. An identical complete pack is a
no-op. The installer adds 58 application icons (461,032 bytes) to a verified
previous pack. Older installations also receive OOPZ (2,809 bytes) and
five updated originals (340,212 bytes).
The installer retains the previous files under their old names.
It also accepts an otherwise complete previous pack
with some of those additions already present and verified. Interrupted
additions are rolled back when possible. Symlinks, unrelated files, incomplete
packs and unrecognized versions are refused. The installer never removes
an existing nonempty pack. A connection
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
