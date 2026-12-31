# FlowLoom observer

The observer is deliberately small and optional. It is loaded only after capability checks and attaches to the administrator-selected LAN boundary. It updates bounded flow counters and emits first-handshake evidence under a byte and connection budget. It never redirects, marks, waits on user space, or copies application payload beyond the configured prefix.

`observe.bpf.c` is freestanding and avoids CO-RE relocations so it can be compiled for kernels that expose the TCX attach API but do not ship vmlinux BTF. The user-space loader must verify map layouts, limits and the configured interface before attachment.
