# Rule compiler

```sh
python3 -m pip install protobuf idna
python3 tools/compile_rules.py rules/example.json build/rules
```

The compiler writes a deterministic `.pb` exchange file and a `.didx` read-only query image. It refuses duplicate fields, unknown fields, unsupported evidence, invalid ports, malformed names, and duplicate semantic rules. Runtime builds only need `src/didx.c` and `include/didx.h`.
