# FlowLoom app control plane

The `gaps` array in `status.json` subdivides two of the entries in `reasons`.
Each finalized flow with `no_endpoint_rule` contributes to one of `udp_443`,
`udp_53`, `udp_other` and `tcp_other`. Each flow with `no_evidence` contributes
to one of `midstream`, `seq_unverified`, `http_disabled`, `no_syn_ack`,
`no_client_data` and `no_host`. The categories describe what was visible at
the selected interface within the sample window. Do not add them again to
the unknown total or infer a protocol from a port number. The counters
remain available with detail storage disabled.

`flowloomd` is a bounded local snapshot writer. The Linux observer adapter sends one JSON object per AF_UNIX datagram over a mode-0600 socket. Offline replay uses one JSON object per line. Events use the public ABI fields `abi`, `event`, connection tuple, `cookie`, `born`, and either a bounded hexadecimal `fragment`, cumulative `meter` counters, `final` counters or observer `health`. `flowloomd` parses the event stream, keeps at most 256 detail rows, writes `records.json`, `catalog.json`, `learn.txt` and `status.json` atomically, and does not open a network listener. The LuCI rpcd adapter reads those local files.

## Device identity mapping

Each entry in `status.json` under `devices` contains an anonymous `device-NNN`
label and counters. Linux live mode maps up to 128 client addresses in the
owner-only file `clients.tsv` (mode 0600) in the state directory. The first
line identifies the run and interface. Fields are separated by tabs.

    run	<device_epoch>	<interface>
    device-001	192.0.2.10
    device-002	2001:db8::10

The privileged management adapter must match the nonempty `device_epoch` in
`status.json` and the interface before joining the snapshots. The epoch combines
monotonic time in nanoseconds and the daemon PID. Labels are assigned in order
of first sighting and apply to one address for one run. A physical device can
have multiple addresses.

The daemon atomically replaces the mapping at startup and on the next snapshot
after new addresses appear. A write failure leaves traffic accounting running.
The next new address triggers another attempt. Clean shutdown removes the file
and clears the epoch. Offline replay leaves the epoch empty and skips the map.
