# CounterSign agent guide

CounterSign is a Stellar Testnet supplier payment treasury. See [README.md](README.md) for the architecture, deployment identifiers, and security limitations.

## How to run

Run from the repository root with Node.js 22 or later:

```bash
npm ci
npm run dev
```

The dashboard needs no wallet and no secrets. It reads the existing Stellar Testnet deployment.

## Build and test

```bash
npm run build
export PATH="$HOME/.cargo/bin:$PATH"
cargo test --manifest-path contracts/countersign/Cargo.toml
```

`npm run build` builds the core SDK, type-checks the web app, and outputs `apps/web/dist`. Run `npm run preview` to serve that build.

## Optional live transaction demo

```bash
npm run demo
```

This requires a built core SDK and local `.env.local` testnet keys. It submits testnet transactions and overwrites `evidence.json`. See the README for creating an independent deployment.

## Conventions

- Contract: `contracts/countersign/src/lib.rs`; tests: `contracts/countersign/src/test.rs`.
- Shared TypeScript SDK: `packages/core/src`. Web app: `apps/web/src`.
- Keep Vite `base: './'` so static hosting works under any path.
- Use Stellar Testnet only and keep spending at zero.
- Never commit `.env.local`, Stellar secret keys, or other credentials. The deterministic ML-DSA-44 keys in the demo are public testnet fixtures only.
- Do not use em-dashes in UI copy or documentation.
