# Engine benchmark

`run_compare.py` extracts the signed baseline revision `e31129c`, compiles it
and the current engine with the same GCC flags, then alternates both binaries
for several repetitions. The benchmark uses the same v5 FLR image by default
and reports the median nanoseconds per call for direct host lookup, HTTP and
TLS handshake classification, and engine initialization.

```sh
python3 engine/benchmarks/run_compare.py \
  --rules engine/build/services.flr --rounds 1000000 --repetitions 5
```

The synthetic cases include exact names, strict child-domain matches, misses,
mixed case and trailing dots. The benchmark is a CPU comparison, not a packet
capture accuracy claim. Keep the compiler, optimization flags, rule image and
round counts unchanged when comparing revisions.
