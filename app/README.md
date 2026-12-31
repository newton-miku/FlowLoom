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
