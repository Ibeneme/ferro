# IPC spike

Compares Unix domain sockets, loopback TCP and stdio between a Rust parent and a Node.js worker, with JSON and hand-written binary metadata. Bodies are raw bytes in both cases.

```bash
rustc -O --edition 2021 main.rs -o target-spike && ./target-spike
```

Needs `rustc` and `node` on Linux or macOS. It takes about a minute. Windows named pipes and napi-rs calls are not covered.

| Column | Meaning |
|---|---|
| `p50_us`, `p99_us` | Round trip for one request at a time, 12 headers in, 1 KiB body out |
| `pipelined_rps` | Requests per second with batches of 64 in flight |
| `stream_mib_s` | Worker to Rust, 256 MiB in 64 KiB chunks |

Run it on an idle machine and compare rounds with each other first: if they disagree widely, discard the run. This measures transport and encoding only. It says nothing about Ferro's speed or any other framework's.

Raw results are in [`results/`](results). They came from [this GitHub Actions run](https://github.com/Ibeneme/ferro/actions/runs/52214644343).
