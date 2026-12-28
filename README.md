# CounterSign v2

**Treasury payments that require both sides: your on-chain approval cap and your supplier's post-quantum signature.**

Built for **Stellar Hacks: Full Orbit** on **Stellar Testnet (Protocol 30)**.

## Links

- **Repository:** [https://github.com/OlsOls4/countersign](https://github.com/OlsOls4/countersign)
- **Live Demo (GitHub Pages, no wallet needed):** [https://olsols4.github.io/countersign/](https://olsols4.github.io/countersign/)
- **Demo Video (GitHub Release, 78 seconds, narrated):** [https://github.com/OlsOls4/countersign/releases/download/v1.0.0/countersign-demo.mp4](https://github.com/OlsOls4/countersign/releases/download/v1.0.0/countersign-demo.mp4)

## What CounterSign Solves

DAOs and crypto-native finance teams regularly delegate recurring supplier payouts to bookkeepers or AI payment agents. Static address allowlists cannot stop intercepted invoice emails that inflate amounts, duplicate invoice submissions, or runaway payment agents that pay above an approved Purchase Order.

CounterSign v2 is a Soroban Protocol 30 treasury contract that enforces **two-sided invoice authorization** before a single stroop of `CSUSD` (test dollars) can move:

1. **Buyer PO Approval Cap (On-Chain):** The treasury admin records a one-time `approve_invoice(supplier_id, invoice_id, max_amount, expiry)` cap on-chain. Delegated bookkeepers and AI payment agents cannot exceed that cap, pay an unapproved invoice, or reuse a consumed approval.
2. **Supplier Post-Quantum ML-DSA-44 Signature (Protocol 30, CAP-87):** The supplier signs the canonical XDR invoice payload with a FIPS 204 ML-DSA-44 key under domain-separation context `countersign/invoice/v1` (matched in-browser via `@noble/post-quantum@0.8.1`). Changing one character of the payout address, amount, token, deadline, or payment reference causes Soroban host verification (`env.crypto().ml_dsa_44_verify`) to reject the transaction.
3. **Cooling-Off Payout & Key Rotation:** Legitimate supplier payout or key changes require a signature from the supplier's *current* ML-DSA-44 key under `countersign/rotation/v1` plus an on-chain cooling-off delay during which the buyer admin can cancel (`cancel_rotation`), incrementing the rotation nonce so cancelled signatures cannot be replayed.
4. **Protocol 30 Muxed Payout Reconciliation (`M...` and `W...`):** Supports classic muxed accounts (`M...`) and Protocol 30 Soroban muxed contract addresses (`W...`), proven live on Stellar Testnet. The muxed ID identifies the supplier's payout account for reconciliation while `invoice_id` in `InvoicePaid` events identifies the invoice.

## Live Stellar Testnet Deployment (Protocol 30)

| Artifact | Address / Hash | Explorer |
| --- | --- | --- |
| **CounterSign v2 Contract** | `CCKLTLYFRMXGJYDIKCHHGWZF7UQ2JRU4PLC7FQDUDP4H4NVEPO4XAVCQ` | [Stellar Expert](https://stellar.expert/explorer/testnet/contract/CCKLTLYFRMXGJYDIKCHHGWZF7UQ2JRU4PLC7FQDUDP4H4NVEPO4XAVCQ) |
| **Supplier Soroban Vault (`W...` receiver)** | `CBRHPF27MSOFDZPEB32ETMCH6ZBEKECSPG5IHZTD23JE633TGFSULT36` | [Stellar Expert](https://stellar.expert/explorer/testnet/contract/CBRHPF27MSOFDZPEB32ETMCH6ZBEKECSPG5IHZTD23JE633TGFSULT36) |
| **Protocol 30 `W...` Muxed Payout Address** | `WBRHPF27MSOFDZPEB32ETMCH6ZBEKECSPG5IHZTD23JE633TGFSUKAAAAAAAAAAPUQPKE` | Muxed ID `4004` |
| **CSUSD SAC Demo Token** | `CDROJ5LVZFHK4W34JWLT52NSIKGWWDTSF6QFGYO6ULIAK6OSX7WK53AH` | [Stellar Expert](https://stellar.expert/explorer/testnet/contract/CDROJ5LVZFHK4W34JWLT52NSIKGWWDTSF6QFGYO6ULIAK6OSX7WK53AH) |

### Measured On-Chain Cost (Live Stellar Testnet)

- **Full two-sided ML-DSA-44 `pay`:** **3,211,482 CPU instructions** (**3.21%** of Soroban's 100M budget)
- **Measured network fee:** **0.0048623 XLM**
- **ML-DSA-44 sizes:** 1,312-byte public key, 2,420-byte signature, explicit FIPS 204 context tags (`countersign/invoice/v1` and `countersign/rotation/v1`)

### Verified On-Chain Proof Transactions

| Check | Outcome | Stellar Expert Transaction |
| --- | --- | --- |
| Buyer PO approval (`INV-2026-14605-01`, cap 2500.00 CSUSD) | PASS | [`c3f19e17c9d9...`](https://stellar.expert/explorer/testnet/tx/c3f19e17c9d95a98b6a29e6afd145dccc48968cbc4ba508b5d60fd682d6e1f2e) |
| Two-sided ML-DSA-44 `pay` to `M...` by delegated bookkeeper (2500.00 CSUSD) | PASS | [`c0ec1f33b9fa...`](https://stellar.expert/explorer/testnet/tx/c0ec1f33b9fa6f3c15cc20a680b1b041db2ffcaef1f86179cf939bc105d2955c) |
| Live Protocol 30 `W...` muxed contract `pay` (1750.00 CSUSD into Supplier Vault) | PASS | [`366e8913499f...`](https://stellar.expert/explorer/testnet/tx/366e8913499fbd243922c09962f9e024854d22d83ab70e4a1ac6c243fca10103) |
| Attack: Over buyer PO cap (3500.00 > 2000.00 CSUSD, `#18 ExceedsApprovedCap`) | REJECTED | [`2c47d8293a18...`](https://stellar.expert/explorer/testnet/tx/2c47d8293a18e6390e1ef4b1b5073f113865333aded7cc071c9201893af77546) |
| Attack: Missing buyer PO approval (`#16 ApprovalRequired`) | REJECTED | [`ad08263d951a...`](https://stellar.expert/explorer/testnet/tx/ad08263d951ab5a3870cbac8350422fd679a6cc744a8f8fd24df2a64cd8bb300) |
| Attack: Swapped payout address (`Error(Crypto, InvalidInput)`) | REJECTED | [`94e7e4772ff9...`](https://stellar.expert/explorer/testnet/tx/94e7e4772ff9b27863eeaf7a45c08b9fa4e7743e87601bcfe4bb79b9aac36cfd) |
| Attack: Inflated invoice amount 10x (`Error(Crypto, InvalidInput)`) | REJECTED | [`42ff060a2067...`](https://stellar.expert/explorer/testnet/tx/42ff060a2067cc4a4a4c8d03a213b475cbcc14b3a376e99c12ca8eef7fe1e41b) |
| Attack: Replayed settled invoice (`#8 InvoiceAlreadyPaid`) | REJECTED | [`e7aa76d0c756...`](https://stellar.expert/explorer/testnet/tx/e7aa76d0c756a9dc9967ead223996afbfd3cb86ece2a27846772e8d0c981de3b) |
| Attack: Forged payout rotation (`Error(Crypto, InvalidInput)`) | REJECTED | [`c76e3c2143ad...`](https://stellar.expert/explorer/testnet/tx/c76e3c2143ad5119795e348abf84fd46531461a25548c2008c5d9e738754c02b) |
| Rotation lifecycle: Propose (`rot_demo`, nonce 0) | PASS | [`4261d875df8a...`](https://stellar.expert/explorer/testnet/tx/4261d875df8a606e04eca8a1749330bd8f1a56305353064bb44bbc62ab0b0f32) |
| Rotation lifecycle: Buyer admin cancels during cooling-off | PASS | [`10482e57c1f9...`](https://stellar.expert/explorer/testnet/tx/10482e57c1f9220c713c1b5a485e93894c668d2acdc281614e3304ada13c745b) |
| Rotation lifecycle: Re-propose (nonce 1) & finalize after cooldown | PASS | [`b5482cf7832c...`](https://stellar.expert/explorer/testnet/tx/b5482cf7832cfc645e3677c23645df48a772e0ac4e13ef7ee750ccadc93b67cc) |
| Post-rotation `pay` with new ML-DSA-44 key (900.00 CSUSD) | PASS | [`ba7937eafe4c...`](https://stellar.expert/explorer/testnet/tx/ba7937eafe4c6c78ab3a503a03bb673d8d122630f4bafc9e6815bc5725b5a3be) |

## Quick Start

### 1. Run Contract Unit Tests (18 Rust tests with real ML-DSA-44 vectors)

```bash
cargo test --manifest-path contracts/countersign/Cargo.toml
```

### 2. Run the No-Wallet Interactive Web Dashboard

```bash
npm install
npm run dev
```

Open the local Vite URL. The dashboard connects directly to the deployed Stellar Testnet Protocol 30 contract with **no wallet required**:
- Loads directly onto **"Phishing Attack: Swapped Payout Address (REJECTED)"** so you see a live ML-DSA-44 refusal immediately.
- Test all 6 presets including **Over Buyer PO Cap**, **Tampered Amount**, **Replay**, **Forged Rotation**, and **Genuine Two-Sided Invoice**.
- Try **Batch Signed-Invoice Import & Verify** to verify 4 signed invoices in parallel (1 PASS, 3 REJECTED) or import/export signed JSON batches.
- Generate a fresh ephemeral ML-DSA-44 keypair in the **Browser Signing Lab** and verify against live Soroban RPC.

### 3. Re-Run the Live Testnet Proof Suite (Optional)

```bash
npm run setup:testnet
node scripts/deploy-testnet.mjs
npm run demo
```

## Repository Structure

```text
contracts/countersign/   Rust Soroban Protocol 30 contract (18 unit tests)
packages/core/           TypeScript SDK (ML-DSA-44 signing, XDR builders, 15s RPC timeout)
apps/web/                React/Vite no-wallet dashboard, attack simulator & batch verifier
scripts/                 Zero-spend Stellar Testnet deploy and live evidence scripts
deployment.json          Live Protocol 30 testnet contract IDs and setup tx hashes
evidence.json            Full verified on-chain proof suite and CPU/fee metrics
.github/workflows/ci.yml GitHub Actions CI (cargo test + npm run build)
```

## Honest Scope & Limitations

- **Outer Stellar transaction signatures remain Ed25519.** Native post-quantum Stellar accounts are planned for 2027; CounterSign protects supplier invoice and rotation authorizations with Protocol 30 ML-DSA-44 today.
- **Initial key onboarding is out-of-band.** Registering a supplier's first ML-DSA-44 public key requires an out-of-band verification step (just like verifying bank details once).
- **CSUSD is a self-issued testnet demo stablecoin** with zero real monetary value.
- **Public demo supplier keys:** The live dashboard uses deterministic public test fixtures so any judge can run live simulations without a wallet. Production suppliers must hold private ML-DSA-44 keys in hardware or KMS. Demo suppliers `acme_uk` and `north_fab` use 7-day rotation cooldowns to protect the shared live deployment during judging.

## License

MIT
