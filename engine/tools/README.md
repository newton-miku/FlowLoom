# Rule compiler

## Runtime catalogue

From the `engine` directory, compile the reviewed service and endpoint
catalogue into a single FLR1 archive using the Python standard library.

```sh
python3 -B -S tools/rulec.py rules/services.json build/services.flr
python3 -B -S tests/catalog_test.py
```

## Offline domain exchange

```sh
python3 -m pip install protobuf idna
python3 tools/compile_rules.py rules/example.json build/rules
```

The exchange compiler writes a deterministic `.pb` file and a `.didx` read-only query image. It refuses duplicate fields, unknown fields, unsupported evidence, invalid ports, malformed names, and duplicate semantic rules. A standalone DIDX index omits service metadata and endpoint records.
