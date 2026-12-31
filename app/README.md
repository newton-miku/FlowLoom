# FlowLoom app control plane

`flowloomd` is a bounded local snapshot writer. The observer adapter feeds one line per aggregated connection with the fields `client dst port proto host service id reason evidence flows up_bytes down_bytes`. It keeps at most 256 rows, writes atomically, and does not open a network listener. The LuCI rpcd adapter reads the resulting JSON.
