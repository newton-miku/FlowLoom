# OpenWrt deployment guide

FlowLoom has two independent OpenWrt functions. `flowloom-core` observes
connections and writes bounded local snapshots. `flowloom-policy` is optional
and can combine static rules with the learning snapshot to select a WAN for
new connections. A fresh installation leaves policy routing inactive. Check
for a retained boot marker before reinstalling or upgrading.

This document describes the checked-in package layout and the safe lifecycle.
It is written for an administrator with a local console or a tested recovery
path. It does not claim compatibility with a particular vendor board.

## Package and build scope

The pinned SDK script targets OpenWrt **24.10.5 mediatek/filogic** with
the GCC 13.3.0 musl toolchain. The package architecture is the SDK's
`aarch64_cortex-a53`. The build host must be an unprivileged Linux x86_64 user.
See the `openwrt-sdk` job in [CI](../.github/workflows/ci.yml) for Ubuntu
build prerequisites, including clang with BPF support, LLVM and qemu-user.
From a Git checkout, run the script at the repository root.

```sh
sh tests/openwrt/sdk.sh /absolute/path/to/an-empty-output-directory
```

The output directory must be empty. The script downloads the pinned SDK unless
`FLOWLOOM_SDK_ARCHIVE` points to a local archive, verifies the fixed SHA-256,
fetches the pinned OpenWrt base, packages and LuCI feeds, and builds the three
FlowLoom IPKs. A cached SDK does not make the build fully offline because feed
revisions and package sources still need to be available. `JOBS` controls the
parallel build and defaults to 3.

The output contains the IPKs, `BUILDINFO` and `SHA256SUMS`. Verify the files in
the output directory before copying them to a router.

```sh
sha256sum -c SHA256SUMS
```

The SDK script disables package signing. Obtain the files and checksum list
from a trusted build. A matching checksum alone cannot authenticate a publisher.
The checks in [check_ipk.py](../tests/openwrt/check_ipk.py) inspect package metadata, file
permissions, BPF sections, a QEMU ARM64 user-space replay, observer help and
policy syntax. They do not prove that a target kernel can attach the eBPF
program or that hardware offload leaves every packet visible.

## Check a router before installation

Run these read-only commands from the router console or an authenticated SSH
session. Before installing or upgrading, back up the current configuration.
Check for an old policy opt-in file, which can reactivate saved routing when
init starts during installation.

```sh
ubus call system board
uname -r
opkg print-architecture
df -h
grep -E 'MemTotal|MemAvailable' /proc/meminfo
if [ -f /etc/flowloom-policy.autostart ]; then echo 'Policy autostart is enabled'; fi
```

The package architecture and all dependencies must match the router. Do not
force installation with `--force-depends` or `--force-architecture`. The core
package needs `jsonfilter`, `usign`, and libbpf 1.3 or newer with
`bpf_program__attach_tcx`. The kernel
must enable the BPF syscall, TCX (upstream since Linux 6.6), network classifier
support, ring buffers and hash-map spin locks. See the
[observer requirements](../observer/README.md). The policy package also needs
nftables 1.0.9 or newer, conntrack marks, full iproute2, policy routing and
`ping -I DEVICE` when active probes are configured.

The SDK targets Filogic ARM64. A vendor firmware may use a modified kernel,
a different libc, a different nftables
feature set or hardware forwarding paths. No package should be treated as
validated on those devices until a target acceptance report records kernel
features, free memory, CPU load, visibility and routing behavior.

## Install and verify the recognition core

Copy one verified version of each desired IPK to a temporary directory on
the router and run the install commands there as root. Ensure the package
feeds match the firmware and can provide dependencies. LuCI additionally
requires `luci-base`, `rpcd` and `jsonfilter`. Recognition and the records
view work independently of the policy module.

```sh
opkg install ./flowloom-core_*.ipk
# optional
opkg install ./luci-app-flowloom_*.ipk
```

Fresh installations use these defaults in `/etc/config/flowloom.settings`.

```text
enabled=0
interface=
profile=small
mode=observe
learning=0
http=0
detail_rows=auto
```

Edit the plain `key=value` file directly or use **应用识别 → 采集与隐私** in
[LuCI](../ui/README.md). The file has no UCI sections. Choose one or more
independently configured LAN devices that see both directions. A blank
selection requests the active LAN recommendations at startup. On first
setup the picker offers verified LANs and leaves observation off. If discovery
finds no candidates or exceeds four, review the available devices manually.
Explicit choices in the settings file use a comma-separated list such as
`br-lan,br-iot`. Saving a selection pins those names.

Discovery checks sysfs topology, logical networks, firewall zones and
default routes. It excludes known WAN and mixed links. A bridge and a member
overlap. An unclassified Ethernet interface or individual member can be
selected alone. Only independent LANs can be selected together. Verify
vendor-specific tunnels and switch layouts before enabling observation.
Multi-LAN observation disables service learning. A scoped client filter uses
`address@ifindex` so equal IP addresses on different links stay separate.

`observe` samples eligible new TCP 443 and 853 handshakes for TLS SNI.
Enabling `http=1` also samples TCP 80 prefixes for HTTP Host. Those prefixes
can contain private headers and data. The observer uses bounded UDP/53
header reads for DNS health. For the first visible uplink datagram it also
checks UDP/3478 STUN/TURN headers and eligible Tailscale signatures on
UDP/3478 and UDP/41641. Only a signature code leaves the kernel alongside
the ordinary UDP metadata and counters. DNS question names, DNS answers
and raw UDP payloads stay out of these events.

In **应用识别 → 采集与隐私**, administrators can explicitly open a
[five-minute HTTP summary or one-minute client trace](HTTP_DIAGNOSTICS.md).
The client trace can run [UDP diagnostics](UDP_DIAGNOSTICS.md) independently
of HTTP. Its temporary packet sockets are separate from ordinary events.
Both windows start off and leave ordinary recording and forwarding unchanged.

In **应用识别 → 规则与诊断** the protocol panel includes tentative port
hints. They cannot classify an application or create a routing lease.
The UDP Tailscale path requires a matching signature and catalogue entry
and is ineligible for learning. `count` disables all payload checks,
application recognition and protocol hints. It still counts flows and
can include IPs and ports when detail recording is explicitly enabled.

Detailed records are off by default. The LuCI timer allows up to seven days.
`detail_rows=auto` chooses a conservative capacity from available memory,
while fixed powers of two from 256 through 16,384 are available within the
[live memory limit](RESOURCE_BUDGET.md). The
legacy `records.json` view remains limited to 256 rows. Use the paged export
before stopping capture, restarting the core or reaching expiry.

OpenWrt may run init hooks during package installation or upgrade. The package
preserves an administrator-modified conffile, migrates an untouched old
`br-lan`/256 default, and reloads a running rpcd after installing the LuCI
object. A missing or malformed `detail_rows` in a legacy conffile keeps 256.
Allow a short restart interval before checking the new methods.

```sh
flowloomd --l0-info
/usr/libexec/flowloom/interfaces list '' 4
# With the optional LuCI package installed
ubus -v list flowloom
ubus call flowloom settings
ubus call flowloom interfaces
```

If the object is missing or the running schema omits `records_page`, verify
that `/usr/libexec/rpcd/flowloom` is executable and run
`/etc/init.d/rpcd reload` when rpcd is running. Check `ubus -v list flowloom`
again. Upgrading only the UI cannot add a second observed LAN or enlarge
an older core's detail ring. Install matching packages before changing these
options. A normal restart discards live rows. An administrator-managed
[single-use checkpoint](MODULES.md) can retain a live single-LAN lease
without extending its deadline. Never recreate a stopped or expired lease.

After enabling observation, check both procd and the daemon status.

```sh
/etc/init.d/flowloom status
logread -e flowloom
cat /var/run/flowloom/status.json
```

The core is inert on a fresh install. Set `enabled=1` only after checking the
interface, profile and hardware visibility. Settings take effect on the next
start. With `enabled=1`, run
`/etc/init.d/flowloom restart` to apply changes now. Use
`/etc/init.d/flowloom enable` for boot startup. Check for `"online":true`,
advancing uptime and traffic counters during a known client transfer. A
running daemon alone does not supply live counters. Both observation and
counting need a working TCX attachment. Stopping the core leaves active
policy routing in place.

## Physical WAN reference

The core procd instance `wan` runs `flowloom-wan` when observation is enabled
in either mode. It is independent of flow classification and the optional
policy package. It changes no routes, acceleration settings or packet hooks.

```sh
/usr/libexec/flowloom/interfaces wan
/etc/init.d/flowloom running wan
ubus call flowloom wan_status
```

The helper identifies dedicated Ethernet devices through sysfs, firewall
zones, interface assignments and routes. It excludes logical PPP links,
shared LAN trunks and CPU links below switch ports. A dedicated VLAN parent
can be counted once when all known children are WAN VLANs. Devices requiring
a vendor mapping may be unavailable. The helper runs at startup and every
five minutes. Failed device reads trigger discovery at the next tick.

The meter reads exact driver `TxBytes` and `RxBytes` counters via ethtool
ioctl. Without that pair it falls back to the interface's sysfs byte counters
and marks the day `degraded`. Netdev counters can miss hardware forwarding.
WAN bytes also include router traffic and framing overhead. They are a
separate reference and never enter the application percentages.

The first read sets a baseline. Wait up to 30 seconds for a measured delta.
`wan_status` reports `running`, `available`, local `day`, `day_since`, `since`,
`last` (Unix seconds), matching `*_hm` labels and the sampling `interval`.
The decimal strings `up_bytes` and `down_bytes` are today's measured totals.
`since_up_bytes` and `since_down_bytes` cover the running instance. Each
entry in `ports` reports its name, current presence, source and daily pair.
Read access needs only the LuCI read grant. This snapshot contains no client,
destination, port number or DNS records.

RAM-only counters restart with the service. No earlier traffic is inferred.
Ticks align to local half-minute boundaries. The delta crossing midnight
belongs only to the running total. A delayed midnight baseline, midday
start, clock jump, missing measurement or changed counter marks the day
`partial`. `gaps` counts separate interruptions. Source, device index and
counter resets establish new baselines. Other valid ports can continue.
A stopped worker, stale file, or no verified interval returns
`available=false`. Only the small snapshot and lock use `/var/run/flowloom`.
The meter retains at most 16 ports per day and examines at most 512 driver
statistics per port. It creates no history on flash.

## Optional rule updates

The core ships a complete local ruleset. A fresh installation never checks
the network. Only an administrator can run an update or opt into automatic
updates in **应用识别 → 规则与诊断**. The scheduled job has its own procd service
and can run while observation is stopped. A prior opt-in in
`/etc/flowloom/rules/state` survives ordinary package upgrades and removal.
Choose **恢复内置** before removal to cancel automatic updates and use the
package defaults on the next install.

Core and LuCI r21 introduce the [v19 catalogue](RULE_SOURCES_V19.md).
Release r22 keeps the same catalogue and signed bundle. When an update
finishes during a status query, r22 reads the selection again so the new
job result and the active version agree. An active v20 survives the upgrade.
Upgrade both packages before using the v20 feed. A core restart resets
in-memory totals, the WAN meter and hourly history. Existing detail records retain the IDs
assigned at capture time. Hot-loading v20 from v19 retains counters. Choose
**恢复内置** to return to v19 offline and pause the scheduler. The version
floor rejects older releases. The legacy r20 channel remains at v18 for
its 323-service catalogue. A bundle from the other channel cannot change
the installed catalogue.

A valid older external image superseded by the new built-in
image remains stored but inactive. The status page shows the built-in
selection and retains the last job result. Damaged or invalid slots still
report an error.

### Upload a signed ruleset offline

On a connected computer, download [flowloom.flb](../rulesets/catalog-19/flowloom.flb)
as a binary file. On a router with the r21 or r22 core and LuCI packages, open
**应用识别 → 规则与诊断 → 手动上传** as an administrator. Older updaters omit
`upload_supported` in `rule_status` and LuCI hides these controls.

1. Click **选择规则包**, select the complete `.flb` file, then click
   **上传并预检**. The router verifies the signed manifest, FLR length,
   SHA-256, service and rule counts, revision and core compatibility in RAM.
   It keeps the current rules active throughout this check.
2. Check the preview against the expected release. For v20 the complete
   bundle is 640,253 bytes and the FLR image is 640,002 bytes with 1,727
   services and 9,979 rules. The preview's rule digest covers the FLR image.
3. Click **确认安装** within five minutes. The updater verifies the package
   again, writes the inactive slot and follows the activation and rollback
   procedure below. Check the result and active version. Upload again if the
   preview expires, another rule task takes its place or installation fails.

Offline updates use the pinned public key and the same revision floor as
network updates. Uploading the active revision is rejected. A restored v19
installation can reinstall its highest accepted external revision if the
digest matches. Uploading never fetches files, changes automatic updates or
overwrites the last network check. It works without `curl` or CA certificates.
Allow RAM for the bundle and its unpacked image (up to about 2 MiB plus
metadata) in `/var/run/flowloom`. A new upload can also have a partial
bundle there. Expired previews cannot be installed and are discarded on the
next rule task or reboot.

The write-only RPC method `rule_upload(session, offset, size, data)` takes
a fresh 32-character lowercase hexadecimal session ID and byte offsets from
zero. `size` is the complete bundle length (maximum 1,049,344 bytes). Send
8,192-byte blocks in order, with a shorter final block as needed, encoded
as lowercase hexadecimal. Require `ok=true` and advance to `next` after
each call. The last block returns `submitted=true` and starts the precheck.
Poll `rule_status` until `busy=false`, `action=upload` and `result=success`.
Verify `upload.session`, `version`, `services`, `count`, `bytes` and `sha256`
inside the preview. `upload.expires_at` is the router's Unix timestamp and
`upload.left` is the remaining lifetime in seconds. After confirmation, send
`rule_upload(session, size, size, "")` and poll for `action=install` and its
final result. The installation consumes that preview.

### Network and automatic updates

For network updates, install `curl` with HTTPS support and `ca-bundle` on
the router. Check its clock and the runtime commands below. BusyBox applets
are sufficient. The core does not depend on the separately packaged `flock`,
the optional policy package or any external service to identify traffic.

```sh
for cmd in curl usign jsonfilter cmp sha256sum flock fsync ubus; do
    command -v "$cmd" || echo "missing $cmd"
done
test -s /etc/ssl/certs/ca-certificates.crt
usign -F -p /usr/share/flowloom/rules.pub
ubus call flowloom rule_status
```

The read-only `rule_status` never connects to the network. The following
example checks the fixed source once. Use one action per request. A response
with `ok=true` confirms submission. Re-read status until `busy=false` and
verify `result`, `message`, and the active version.

```sh
ubus call flowloom rule_update '{"action":"check"}'
ubus call flowloom rule_status
```

| Action | Effect |
| --- | --- |
| `check` | Verify the remote manifest and cache the result in RAM |
| `apply` | Recheck the manifest, verify a newer compatible image, and activate it |
| `auto_on` | Start the scheduler, wait 5 minutes, then check and apply every 24 hours |
| `auto_off` | Stop future automatic checks while retaining the selected rules |
| `restore` | Select the built-in rules offline and pause automatic checks |

All jobs require `flock`. Persistent writes also require `fsync`. The automatic
preference is `auto`. The procd scheduler state is `auto_running`. If it stops,
disable and re-enable automatic checks, then verify both fields. Failed startup
attempts revert the preference. A missed run waits for the next interval.
`checked_at` records the last verified manifest in RAM. `updated_at` records
the most recent change of the selected image, including restoration.
`finished_at` records job completion. These values are Unix seconds, with
zero for unknown. The displayed metadata uses a RAM cache when possible.
Startup and update paths independently revalidate the selected image.

The router requests only `manifest`, `manifest.sig` and the named image from
`https://raw.githubusercontent.com/newton-miku/FlowLoom/main/rulesets/catalog-19`.
It sends no traffic records. The download service sees the router's public
address and request times. TLS verification and the pinned usign public key
are mandatory. Redirects, malformed metadata, invalid signatures, incompatible
catalogues, lower revisions, and conflicting hashes for the same accepted
revision are rejected. Restoring the built-in rules retains the version floor.

### Activation and rollback

Allow up to 1 MiB of temporary image storage plus metadata in RAM for a
network download, or the offline upload space described above. Allow two
1 MiB slots plus replacement space under `/etc/flowloom/rules`. The updater
stages a verified image in the inactive slot and atomically replaces
`/var/run/flowloom/active.flr`. For a running daemon, it issues SIGHUP to
the daemon alone and checks `status.rules.generation`, `version` and
`reload_error`. On failure it restores the previous link and asks the daemon
to confirm the previous rules. If that confirmation also fails, inspect
`ubus call flowloom status`, the symlink target and the reported error before
retrying. With the daemon stopped the selection takes effect at the next
start. A failed external slot check on startup falls back to the built-in rules.
Normal hot reload preserves the detail deadline and existing flow totals.
It clears learned routing hints. A full package upgrade can restart the
daemon and requires the ordinary detail export or checkpoint procedure above.

### Publishing compatible rule images

Use a trusted host with `usign`, Python 3.9+ and a native `app/flowloomd`.
Keep the signing key outside the checkout and output directory. Sign only
reviewed releases. The signing tool stages files locally and never uploads.

```sh
make -C app all
python3 tools/publish_rules.py --secret /secure/flowloom.key /tmp/new.flr
python3 tools/publish_rules.py --verify
```

Each revision must increase beyond the built-in version and every previous
published version. Preserve the service IDs, names, categories and learning
flags. Ship a new core package when changing the service catalogue. Publish
the SHA-256-named image, manifest, detached signature and `flowloom.flb`
together under `rulesets/catalog-19/`. Keep the r20 feed in `rulesets/stable/`. Retain previous images for clients seeing
a cached manifest. Ship key changes in the trusted core package.

The publisher builds one offline upload file from the exact bytes of the
one-line manifest, the two-line usign signature (all lines terminated by LF)
and the complete FLR. `--verify` checks the bundle byte for byte as well as
the signed release. To add the file to an existing signed release, run
`python3 tools/publish_rules.py --bundle-only` with the same verification
inputs. This does not need the private key or change the signed revision.

## Install the optional policy package

The policy package installs the controller, monitor and an example
`/etc/config/flowloom.policy`. It supplies the dependency on `flock` for
serializing route writes in LuCI. Check that the package manager can
resolve both `flock` and `iputils-ping` on vendor firmware. Having commands
with similar names as BusyBox applets may be insufficient for dependency
resolution. A fresh installation starts inactive. It does
not contain `/etc/flowloom-policy.autostart`, and a plain init `start` does not
apply a saved policy when there is no active journal and no autostart marker.

```sh
opkg install ./flowloom-policy_*.ipk
/etc/init.d/flowloom-policy status
```

Before any apply, save the current routing and policy configuration. Inspect
existing mwan3, PBR, proxy and firewall rules, including mark masks, routing
table IDs and rule priorities. FlowLoom's default reserve is `0x0F000000`,
table IDs are `1000 + WAN ID`, rule priorities are `11000 + WAN ID`, and the
routing protocol number is 196. The `reserves` directive changes the mark
shift, table base and rule priority base. Protocol 196 and the `inet flowloom`
table name are fixed. Resolve conflicts before applying. WAN IDs range from
1 through 14. Inspect the live rules and routes separately.

```sh
ip -4 rule show
ip -6 rule show
ip -4 route show table all
ip -6 route show table all
nft list ruleset
```

The example file uses documentation addresses and must not be applied as-is.
Use actual WAN devices, local addresses and next hops. The optional WAN prefix
installs a **destination route** in that WAN table. Leave the IPv4 builder
field at `0.0.0.0/0` to skip this extra route. Configure WAN addressing,
forwarding acceptance and any NAT separately. Lines without `probe` entries are
considered healthy, so a main/backup example without probes does not provide
failure detection.

## Read-only policy checks

Validate syntax and inspect the generated policy. These checks do not change
the kernel or test live route collisions, connectivity or failover. See the
[configuration reference](../policy/README.md) for examples and directives.

```sh
flowloom-policy check /etc/config/flowloom.policy
flowloom-policy plan /etc/config/flowloom.policy
flowloom-policy ip /etc/config/flowloom.policy
flowloom-policy nft /etc/config/flowloom.policy
```

The `ip` and `nft` outputs are generated text. Do not pipe them directly to
`ip` or `nft` as an installation shortcut. Resolve every conflict shown by the
checks before proceeding.

## Apply, reload and monitor

In LuCI, preview with `plan` before choosing Apply. The backend checks the
candidate, runs `apply` for a new policy or `reload` for an active policy,
then saves the file and starts the monitor. If saving or monitor startup
fails on first activation, LuCI attempts rollback. After a reload it leaves
the new routing in place and reports the error. Check the saved file,
runtime policy and monitor individually before proceeding.

For first activation from a shell, keep an out-of-band management path
available. After reviewing the plan, run the following as root. On monitor
startup failure, the explicit stop attempts to undo the preceding manual
apply. If any step fails, inspect the journal before retrying.

```sh
cfg=/etc/config/flowloom.policy
if flowloom-policy check "$cfg" && flowloom-policy apply "$cfg"; then
    if ! /etc/init.d/flowloom-policy start; then
        echo 'Monitor failed, requesting cleanup' >&2
        /etc/init.d/flowloom-policy stop
    fi
fi
flowloom-policy status "$cfg"
/etc/init.d/flowloom-policy status
logread -e flowloom
```

Confirm `"active":true` and a running monitor. The monitor consumes learning
snapshots and waits five seconds between passes. With probes configured it
launches one background probe pass at a time. Check actual WAN choices using
fresh connections from LAN clients. Interface byte counters include unrelated
traffic. Verify that management access, local destinations and NAT still work.

Changing the LAN or WAN topology requires a stop before editing and a fresh
apply. Changing only rules, groups, probes or service mappings on an active
topology requires an explicit reload.

```sh
cfg=/etc/config/flowloom.policy
flowloom-policy check "$cfg" && flowloom-policy reload "$cfg"
```

Do not use `/etc/init.d/flowloom-policy restart` as a universal reload command.
Without the autostart marker, restart can stop an active policy and then leave
it inactive. The controller serializes mutating operations with a short-lived
lock. Health probes run asynchronously and an unreachable probe can take
several seconds without blocking the forwarding path.

## Explicit boot takeover

Enable boot takeover only after a manual apply has been tested from a local or
out-of-band session.

```sh
/etc/init.d/flowloom-policy enable && touch /etc/flowloom-policy.autostart
```

The marker is an existence switch. Stopping the service keeps the saved policy
and marker. To permanently cancel automatic takeover, remove the marker first,
then stop and disable the init service.

```sh
rm -f /etc/flowloom-policy.autostart &&
    /etc/init.d/flowloom-policy stop &&
    /etc/init.d/flowloom-policy disable
```

## Recovery and restoration

The safest stop operation is the no-argument init command. It uses the private
saved topology and journal, so it can remove FlowLoom's own routes and rules
even when the current disk configuration is damaged.

```sh
/etc/init.d/flowloom-policy stop &&
    test ! -e /var/run/flowloom-policy/state &&
    echo 'Policy journal cleared'
```

If cleanup fails, keep the journal and state files in place. Restore the
controller binary or resolve the reported route, rule, mark or table conflict,
then retry stop. Do not manually delete `/var/run/flowloom-policy/state` and do
not flush a shared routing table. A journal with `active=0` still represents
unfinished cleanup and must be handled before another apply.

Stopping removes only items recorded as installed by FlowLoom. It does not
restore a different policy service that an administrator had previously
disabled. To return to a prior setup, stop FlowLoom, restore the saved mwan3 or
PBR configuration, run its own read-only checks and then re-enable that service.
To restore a prior FlowLoom policy instead, restore the backed-up file after
stop, review the plan and repeat first activation. Verify the resulting
routes, firewall and new LAN client connections before enabling boot takeover.

## Uninstall

First follow the permanent cancellation steps above. Verify that the journal
is gone before removing the policy package. Avoid forced package removal
because it can leave routes, rules or a monitor behind. Run only the lines
for installed components. Stop on any error.

```sh
test ! -e /var/run/flowloom-policy/state && opkg remove flowloom-policy
# Optional full removal after successful policy cleanup
opkg remove luci-app-flowloom
/etc/init.d/flowloom stop && opkg remove flowloom-core
```

The policy package has a pre-removal hook that requests init stop while the
router is online and a journal exists. A cleanup failure is returned to the
package manager. The administrator-created autostart marker may remain after
removal, so inspect it before reinstalling. Removing policy does not require
removing the core. The core can continue providing recognition snapshots and
the LuCI page can continue without the route tab.

## Resource and visibility limits

The configured caps and measured isolated values are maintained in
[`docs/RESOURCE_BUDGET.md`](RESOURCE_BUDGET.md). The compact profile summary
below is only a starting point.

| Profile | BPF flow slots | Daemon sample slots | Rule archive cap | Starting point |
| --- | ---: | ---: | ---: | --- |
| tiny | 1,024 | 32 | 1 MiB | 128 MiB routers with little free memory |
| small | 4,096 | 128 | 2 MiB | 256 MiB routers |
| medium | 8,192 | 256 | 4 MiB | 512 MiB routers |
| large | 65,536 | 1,024 | 12 MiB | x86-64 or 1 GiB+ ARM64 |

The archive cap limits the rule file only. Allow additional memory for the
daemon, observer, BPF maps, conntrack, kernel networking slabs, LuCI, dnsmasq
and vendor acceleration buffers. Start a memory-constrained 128 MiB target at
`tiny` and `count`, then measure RSS, map sizes, conntrack count, CPU busy,
packet rate and free memory under real traffic.

Hardware NAT, WED and similar acceleration can bypass the selected TCX hook.
Application accounting includes only packets visible at those hooks. It
does not count bypassed traffic as a visibility-gap denominator, so reported
totals must not be read as complete traffic accounting. FlowLoom does not
change hardware offload settings. Measure visible packet and byte ratios with
offload both enabled and disabled before deciding whether an application-based
route is trustworthy on a target device. The observer also skips IP fragments,
nested VLANs and IPv6 extension chains.

## What the policy can and cannot guarantee

The kernel evaluates explicit `rule` entries, learned services, `fallback`
entries and then the `default` group. Put broad TCP 443 matches in `fallback`
if application matches should win. With one LAN, `mode=observe` and `learning=1`, the
daemon currently produces leases for learnable, untagged IPv4 TCP results
on 443 and 853, plus 80 if HTTP sampling is enabled. Leases last at most
60 seconds from first observation. A matching `service` directive can affect
a future connection with the same client IP, destination IP, protocol and
destination port after the monitor refreshes the snapshot.

The selected WAN mark stays in conntrack. Later evidence cannot move an
existing marked connection. Weights set the probability of a new connection
choosing a WAN. The byte split depends on connection sizes and lifetimes.
One connection cannot combine the bandwidth of both lines.
