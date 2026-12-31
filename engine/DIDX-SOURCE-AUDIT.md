# DIDX source and license audit

FlowLoom ships the small DIDX v1 reader and offline rule compiler in this directory. The implementation was reviewed as an independent public-format prototype before it was copied into this repository. It contains no router image, access log, icon bundle, private application database, or credential.

The reader is a bounds-checked, little-endian, read-only index. It validates the complete image, including offsets, canonical host names, slot references, clauses, probe limits, and CRC, before publishing a view. Querying does not allocate and accepts only a host extracted by a protocol parser plus an observed evidence kind and destination port.

`tools/domain_codec.py`, `tools/compile_rules.py`, and `tools/domain_v1.proto` are the offline compiler. They use the Python `protobuf` package to create a portable exchange message and a DIDX image. The router runtime does not need Python or protobuf. Rule input is user-authored JSON and must contain explicit evidence, port, match mode, application id, and stable rule id. Unsupported predicates are rejected instead of widened into a guess.

`rules/example.json` contains the synthetic exchange example. The runtime catalogue in `rules/services.json` uses the FLR schema and the [reviewed public sources](../docs/RULE_SOURCES.md). The project does not redistribute an iKuai/OAF commercial rule database or application icon assets.

The runtime C files are released under GPL-2.0-only with the rest of FlowLoom. If a downstream distributor keeps the compiler as a separate component, it must preserve the notices of its Python dependencies and any local rule-data licenses.

