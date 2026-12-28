# AGENTS.md

Engineering notes and invariants for working on CounterSign v2.

## Architecture

- `contracts/countersign/src/lib.rs`: Soroban Protocol 30 smart contract (`soroban-sdk = "30.1.0"`).
  - Two-sided invoice settlement: enforces both buyer-side on-chain `InvoiceApproval { max_amount, expiry, active }` (admin-only `approve_invoice` / `revoke_approval`) and supplier-side FIPS 204 ML-DSA-44 verification (`env.crypto().ml_dsa_44_verify`, CAP-87) over canonical XDR `signing_payload`.
  - Checks-effects-interactions in `pay`: marks `PaidInvoice` and removes `InvoiceApproval` BEFORE calling SAC `token_client.transfer`.
  - Supports `G...`, `M...`, `C...`, and Protocol 30 `W...` muxed contract addresses via `MuxedAddress`.
  - Cooling-off key/payout rotation (`propose_rotation`, `cancel_rotation`, `finalize_rotation`) with explicit nonce increment on cancel and finalize.
- `packages/core/`: Shared TypeScript SDK using `@noble/post-quantum@0.8.1` and `@stellar/stellar-sdk@17.4.0`. All RPC calls are wrapped with 15s `AbortSignal.timeout` via `withRpcTimeout`.
- `apps/web/`: Read-only, no-wallet React/Vite dashboard connected live to Stellar Testnet RPC. Includes interactive 6-preset two-sided attack simulator, 4-invoice Batch Signed-Invoice Verifier, Stellar Testnet Proof Ledger, live Supplier Registry, and Browser ML-DSA-44 Key Lab.
- `scripts/`: `deploy-testnet.mjs` and `demo-testnet.mjs` use `execFileSync` with `STELLAR_ACCOUNT` env passing and secret-scrubbing error handlers so Stellar secret keys (`S...`) are never echoed.

## Live Testnet State (v2)

- CounterSign v2 Contract: `CCKLTLYFRMXGJYDIKCHHGWZF7UQ2JRU4PLC7FQDUDP4H4NVEPO4XAVCQ`
- Supplier Soroban Vault (`W...` receiver): `CBRHPF27MSOFDZPEB32ETMCH6ZBEKECSPG5IHZTD23JE633TGFSULT36`
- CSUSD SAC Token: `CDROJ5LVZFHK4W34JWLT52NSIKGWWDTSF6QFGYO6ULIAK6OSX7WK53AH`
- Demo suppliers: `acme_uk` (`M...`, 7d cooldown), `north_fab` (`W...`, 7d cooldown), `rot_demo` (15s cooldown, rotated during proof suite).
- Live 30-day simulator PO approvals: `INV-DEMO-2026-01` (2,500 CSUSD), `INV-BATCH-2026-01` (2,500 CSUSD), `INV-BATCH-2026-02` (2,500 CSUSD), `INV-BATCH-2026-03` (1,000 CSUSD).

## Commands

- Contract tests: `export PATH="$HOME/.cargo/bin:$PATH" && cargo test --manifest-path contracts/countersign/Cargo.toml` (18 unit tests)
- Contract WASM build: `export PATH="$HOME/.cargo/bin:$PATH" && stellar contract build --manifest-path contracts/countersign/Cargo.toml`
- Core + Web build: `npm run build`
- Live testnet evidence suite: `npm run demo`

## Invariants

- Never commit `.env.local` or any Stellar `S...` secret key.
- Keep Soroban struct `ScVal` map keys sorted lexicographically in `packages/core/src/client.ts`.
- Do not use em-dashes in UI copy, code comments, or documentation.
