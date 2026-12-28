# Ferro

**Ship less, feel instant.** A web framework with a Rust server in front and ordinary React and TypeScript behind it.

> **Status: design phase.** There is no framework to install yet. This repository holds the technical proposal, the original brief and one benchmark used to choose an IPC design. The npm package named `ferro` is unrelated.

## The idea

- Rust handles HTTP, routing, static files, caching and overload protection.
- Node.js runs your components and npm packages in separate, supervised processes.
- Pages send no JavaScript unless they contain an interactive component.
- You write TypeScript, never Rust.

Ferro will not support React Server Components in its first version, so it is not a drop-in replacement for the Next.js App Router. The [proposal](docs/PROPOSAL.md#no-react-server-components-in-v1-d4) explains why.

## Read

- [Technical proposal](docs/PROPOSAL.md): architecture, trade-offs, risks and open decisions
- [Original brief](docs/BRIEF.md): goals and full requirements
- [IPC benchmark](benchmarks/ipc-spike): Rust-to-Node transport and encoding comparison

## Contribute

The most useful help now is criticism of the [open decisions](docs/PROPOSAL.md#1-decisions-requiring-approval). Please open an issue.

## License

[MIT](LICENSE)
