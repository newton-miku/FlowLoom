# Engine benchmark

`run_compare.py` compares engine source at Git commit `e31129c` by default with
the current working tree, including local source edits. Both binaries use the
current benchmark harness, identical GCC flags and one rule image supplied
by `--rules`.

The script validates and reports all ten workloads in `bench_engine.c`.

* `didx` and `fl_host` host lookups
* `endpoint` IP, protocol and port lookup
* `http` request classification
* `tls`, `tls_4096`, `reverse_4096`, `repeat_4096` and `conflict_4096`
  fragmented, retransmitted and conflicting TLS handshake cases
* `init` engine initialization

Measured repetitions alternate process order between
`baseline,candidate` and `candidate,baseline`. Each pair validates the memory
layout, sink value, round count, hit count and workload order. The script then
prints median nanoseconds per call and baseline-over-candidate speedup for
every workload. Two warm-up repetitions run by default and are excluded from
the reported medians. Reverse, retransmission and conflict workloads each
run `floor(rounds / 20) + 1` iterations. The others run the full count.

```sh
python3 engine/benchmarks/run_compare.py \
  --baseline e31129c \
  --rules engine/build/services.flr \
  --rounds 500000 --repetitions 10 --warmups 2
```

The baseline commit must exist in local git history. In a shallow clone, the
script gives a fetch/full-clone message when it is unavailable. A benchmark is
a CPU comparison and does not establish packet-capture coverage or traffic
identification accuracy.
