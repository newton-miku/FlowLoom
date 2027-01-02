# FlowLoom

FlowLoom is an open-source Linux/OpenWrt engine for connection-scoped
application evidence. An optional policy module can consume those results for
high-performance multi-WAN routing.

The forwarding path remains in the kernel. The observer is a bounded eBPF TCX
program that only counts packets and copies explicitly budgeted handshake
fragments. The user-space engine parses TLS SNI and HTTP Host with strict
connection generation isolation. The optional policy controller programs
conntrack marks and independent routing tables through nftables and iproute2.
The LuCI app is a local authenticated view over rpcd and can show recognition
data without the policy module.

## Status

This repository is an active engineering preview. Checked-in CI now runs the offline engine, real Linux TCX attachment, isolated nftables policy tests, OpenWrt lifecycle tests and a real OpenWrt 24.10.5 Filogic SDK package build. The software and SDK jobs validate compatibility. Hardware acceleration, HNAT/WED visibility, multi-WAN throughput and application accuracy remain hardware-specific acceptance items.

## Build

```sh
make test
make core
make policy       # optional
make all          # core plus policy
```

On OpenWrt, install `flowloom-core` for recognition and bounded records.
Fresh installations leave observation disabled. The optional
`luci-app-flowloom` package provides the local **Application Recognition** LuCI menu with
separate dashboard, records, diagnostics and privacy pages. Review the
recommended LANs, select up to four independent interfaces and choose a
[resource profile](docs/RESOURCE_BUDGET.md) before enabling the observer.
Details require a separate opt-in. See the [OpenWrt guide](docs/OPENWRT.md)
for setup and upgrade checks. Add
`flowloom-policy` only when application results should drive multi-WAN routing.
The policy package is independent and can be removed while the recognition
service continues to run.

Official application and device artwork is optional. The public source tree
contains only pinned HTTPS sources and SHA-256 metadata. Use
`python3 tools/install_icons.py --cache .local/icon-cache --download` on a
trusted workstation to verify the originals, then add `--apply --host
user@router` to install them over SSH. The router never contacts vendor sites,
and the LuCI page falls back to verified firmware resources when no optional
artwork pack is present. See [the artwork-pack guide](docs/ICONS.md).

The Linux observer adapter is built with libbpf and requires a matching
`observe.bpf.o` object. On a Linux build host, run `make -C observer all bpf`.
OpenWrt starts the adapter only when that object is present under
`/usr/lib/flowloom`, so a package without a kernel-matched object remains a
safe count/replay installation.

Required for the runtime policy controller are `nft` 1.0.9 or newer, `ip-full`, a Linux kernel with conntrack marks and policy routing, and CAP_NET_RAW only when active health probes are enabled. The engine itself has no network access and can be built without libpcap, Python or a regex runtime.

## Quick start in an isolated namespace

```sh
./policy/flowloom-policy check examples/policy.conf
./policy/flowloom-policy plan examples/policy.conf
./policy/flowloom-policy nft examples/policy.conf
```

Use `apply` only after checking the generated plan on a disposable namespace. The default mode is observation. No command in the repository changes a real router unless an administrator explicitly invokes it with root privileges.

## Design guarantees

- Existing forwarding continues when observation, parsing or the UI is unavailable.
- A decision is made once per eligible connection and stored in conntrack state.
- Late application evidence can inform future connections. It cannot move an existing connection.
- Unknown, ambiguous, shared-CDN and ECH cases remain explicit unknown results.
- Detailed records are off by default and are bounded, local and exportable.
  The compatibility snapshot retains up to 256 rows. On a router with
  sufficient available memory the paged reader supports up to 16,384 rows,
  with at most 64 rows per RPC response.
- [Signed rule updates](docs/OPENWRT.md#optional-rule-updates) are opt-in.
  A compatible image can reload while observation continues. Restore the
  built-in image offline to pause automatic updates and undo a selection.
- The [WAN reference](docs/OPENWRT.md#physical-wan-reference) samples dedicated
  port counters every 30 seconds. Hardware forwarding may bypass the observer.
  Only observed flows contribute to application shares.
- [DNS diagnostics](observer/README.md#dns-visibility) count visible UDP/53
  requests, replies and matches. They retain no question names or answers.
- Public DNS endpoint grouping keeps `119.29.29.29:53/UDP` and `223.5.5.5:53/UDP` as separate provider records while preserving source ports in detail rows.

## Offline rule updates

Download the [signed FlowLoom rule bundle](https://raw.githubusercontent.com/newton-miku/FlowLoom/main/rulesets/stable/flowloom.flb)
on a computer that has internet access. In LuCI r20 or later, open
**应用识别 → 规则与诊断**, select `flowloom.flb` and upload it for verification.
Review the verified version, service count, rule count and image SHA-256,
then confirm installation. The router needs no internet access for this
operation. Keep the bundle intact. Raw `.flr` images and OAF files cannot
be installed through this form. See [update and recovery](docs/OPENWRT.md#optional-rule-updates).

## Rule coverage

The built-in **v14** catalogue covers **323 services in 27 categories**.
It contains 1,118 distinct hostnames, 1,469 host conditions and 66 public DNS
endpoint conditions (1,535 total). It retains all v13 rules and covers 39
[education-network mirror hosts](docs/RULE_SOURCES_V14_V15.md) over TLS/443
and HTTP/80. HTTP sampling is optional. Signed v15 adds 20 hosts and
[v16](docs/RULE_SOURCES_V16.md) adds two more, bringing the total to 61
mirror hosts. USTC and Tsinghua keep their existing service IDs.

Signed **v17** adds [eight TCP/443 endpoints](docs/RULE_SOURCES_V17.md)
for Alibaba Cloud and Google Public DNS. Use core r20
for TCP/443 fallback when no hostname is available. An endpoint identifies
the provider without proving a DoH query or enabling address learning.
The cumulative **v18** release adds [Steam and other game downloads](docs/RULE_SOURCES_V18.md).
It covers 1,216 distinct hostnames, 1,693 host conditions and 74 endpoints
(1,767 total conditions). Restoring the built-in rules selects v14 offline.

For a low recognition rate, first check how many unknown bytes have a visible
hostname. Host rules can help those flows. QUIC, ECH, midstream samples and
hardware forwarding can leave no usable evidence at the observer. See the
[OAF adaptation design](docs/OAF_FEATURE_LIBRARY_ADAPTATION.md), the
[coverage audit in Chinese](docs/OAF_COVERAGE_AUDIT.md),
[offline coverage report](docs/COVERAGE_REPORT.md) and
[rule sources and reproduction steps](docs/RULE_SOURCES.md#reproduce-v9-through-v18).

## Repository layout

- `engine/` bounded protocol evidence parser and offline rules
- `policy/` multi-WAN compiler and controller
- `observer/` eBPF TCX source, libbpf loader and event contract
- `app/` local control-plane integration
- `ui/` LuCI and offline management interface
- `openwrt/` package skeleton and init/ACL files
- `tests/` deterministic synthetic tests and isolated test helpers
- `docs/` architecture, resource budget, compatibility and verification notes

## Privacy and licensing

The repository contains original source, reviewed public domain conditions,
synthetic examples and reproducible tests. Private firmware, router
credentials, personal logs, paid feature libraries and third-party icons are
excluded. Source files are GPL-2.0-only. Some normalized rule data is derived
from CC BY-SA sources and is documented in `docs/RULE_SOURCES.md`. The
applicable source license takes precedence over the software license.

Contributions should include a reproducible test and a statement that no private traffic captures or proprietary rule data were added.


## Validation boundary

The checked-in automated tests run on Windows with a strict MinGW C11 compiler and on Ubuntu 24.04 with deterministic synthetic input, real TCX attachment, nftables namespaces, service lifecycle checks and the pinned OpenWrt SDK. The isolated Linux tests use disposable namespaces and QEMU RAM guests. They do not validate a particular C8 board, hardware NAT/WED visibility, forwarding throughput or production application precision. Those require a target-router acceptance report before enabling observation or policy permanently.
