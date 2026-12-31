# FlowLoom observer

The observer is deliberately small and optional. It is loaded only after capability checks and attaches to the administrator-selected LAN boundary. It updates bounded flow counters and emits first-handshake evidence under a byte and connection budget. It never redirects, marks, waits on user space, or copies application payload beyond the configured prefix.

`observe.bpf.c` is freestanding and avoids CO-RE relocations so it can be compiled for kernels that expose the TCX attach API but do not ship vmlinux BTF. `flowloom_observer.c` is the minimal Linux/libbpf loader. It opens the object, verifies the expected maps and programs, attaches both TCX directions, consumes the ring buffer, and forwards bounded fragment and health events to `flowloomd` through its owner-only AF_UNIX datagram socket.

Build on Linux with clang, libbpf, libelf and zlib installed. The `bpf` target
produces the freestanding object and the default target builds the userspace
loader.

```sh
make -C observer bpf
make -C observer
./observer/flowloom-observer \
  --object observer/observe.bpf.o \
  --interface br-lan \
  --socket /var/run/flowloom/events.sock
```

The loader intentionally fails closed when the object, map names, TCX attach,
ring buffer or event socket is unavailable. It does not modify forwarding or
install policy routes. Windows builds run the source-level observer check and
skip the Linux-only loader link.
