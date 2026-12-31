# Module boundaries

FlowLoom has a small core and optional control-plane modules.

## Core recognition module

The core consists of `engine/`, `observer/` and the bounded record consumer in
`app/`. It observes eligible connections, extracts TLS SNI or HTTP Host evidence,
matches an immutable DIDX rule image and publishes a connection result. It does
not require nftables, iproute2, conntrack, mwan3, a policy-routing daemon or a
JavaScript runtime. A device can deploy this part for application statistics and
diagnostics while leaving its existing forwarding path unchanged.

The core result is transport-neutral. A result contains a stable service ID,
evidence type, confidence/status, destination endpoint and an optional reason.
Consumers can store it, export it or use it for a local policy decision.

## Optional policy-routing module

`policy/` is an optional consumer of core results. It owns only the reserved
conntrack mark bits and its own route tables. When installed, it converts an
application decision into a connection-scoped mark, restores that mark on later
packets and selects a WAN using nftables and iproute2. It is not linked into the
recognition parser and can be omitted from a small installation.

The policy module follows three rules.

1. An existing connection keeps its mark for its lifetime.
2. A late recognition result is eligible for future connections only.
3. If the policy module is stopped or unavailable, the core keeps observing and
   the router keeps its existing default forwarding behavior.

This separation also makes it possible to replace the policy consumer with an
existing mwan3 integration, a local API consumer or a test harness without
changing the core parser.

## Build choices

```sh
make core       # recognition and observer-facing components
make policy     # optional nftables/iproute2 policy controller
make all        # both groups
```

The OpenWrt package may expose separate packages in the future. The current
repository keeps one source tree so that the public ABI and test fixtures are
shared.

The OpenWrt packaging now exposes that split directly. `flowloom-core` contains
the observer-facing recognition runtime, record consumer, RPC read surface and
init service. It has no nftables or policy-routing dependency. `flowloom-policy`
depends on the core package plus nftables and ip-full, and installs the separate
policy controller and its opt-in init service. Installing or stopping the policy
package does not stop recognition. The core service also does not disable
hardware forwarding or insert a software bridge into the packet path.

The core package installs the immutable compiled catalogue at
`/usr/share/flowloom/services.flr`. The observer/loader integration should open
that path and publish only service IDs and bounded evidence to the record
consumer. The catalogue is versioned separately from the daemon so a rule image
can be validated and replaced atomically.
