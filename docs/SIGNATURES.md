# Offline TCP signature experiment

The production observer currently collects TCP stream prefixes on 443 and 853
in recognition mode. Port 80 requires explicit HTTP opt-in. The observer sends
no UDP payload. The matcher in `engine/src/flowloom_signature.c` is linked only
into the offline engine tests. No change to packet capture, the daemon, FLR
files or the live recognition statistics is implied.

## What the experiment checks

The synthetic peer handshake follows the
[BEP 3 peer protocol](https://www.bittorrent.org/beps/bep_0003.html).
A candidate needs at least 68 bytes and an exact 20-byte prefix at offset zero,
consisting of the length byte 19 and the ASCII name `BitTorrent protocol`.
The remaining 48 bytes hold reserved flags, an info hash and a peer ID. Those
values are opaque. The test accepts a flag change, rejects every single-byte
change to the length or name, and checks all 68 shorter prefixes. Even a full
match identifies only a protocol hint. It cannot determine the application,
the owner of a peer IP or the contents of the transfer.

Run from the repository root with `make -C engine test`, or build the small
standalone test with `make -C engine tests/signature_test` and then run
`./engine/tests/signature_test`.

## Scope and limits

* `flowloom_signature_init` validates one immutable table of up to 128 rules
  once. Each rule has a destination port range, a minimum prefix length and
  up to 24 masked bytes at strictly increasing offsets inside that length.
  A port alone cannot produce a match. UDP rules are rejected.
* The caller must supply a contiguous client prefix beginning at stream offset
  zero. At most 4 KiB are accepted. A stream prefix has no stable packet end,
  so negative packet-relative offsets have no meaning here.
* Conflicting labels suppress attribution. A potential longer match suppresses
  shorter matches, even if sampling ends early. Only an unambiguous complete
  match exposes a label. Matching rules for the same label choose the smallest
  rule ID. Protocol and application identifiers are mutually exclusive.
* With MinGW x86-64 the rule struct is 120 bytes. A full 128-rule array occupies
  15 KiB plus a small table descriptor. Matching allocates no heap memory and
  has a worst-case limit of 3,072 byte comparisons per prefix. The live daemon
  allocates no memory for this experiment.

Any future adapter must honor the existing capture controls, fragment
ordinals, byte coverage, sequence checks and overlap rejection. Protocol hints
must remain separate from application accounting and address learning.
