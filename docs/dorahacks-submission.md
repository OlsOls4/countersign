# CounterSign: DoraHacks Submission

## Create new Build

### Name of your Build

CounterSign

### Brief description

Two-sided Stellar treasury that requires the buyer's on-chain purchase order cap and the supplier's post-quantum signature before paying an invoice.

### Tags

Stellar, Soroban, Post-Quantum, Treasury, Payments

### Team Info

Olly McBride, solo builder based in Bristol, United Kingdom. GitHub: [OlsOls4](https://github.com/OlsOls4).

### Links

- Repository URL: [https://github.com/OlsOls4/countersign](https://github.com/OlsOls4/countersign)
- Live Demo URL (GitHub Pages): [https://olsols4.github.io/countersign/](https://olsols4.github.io/countersign/)
- Demo Video URL (GitHub Release): [https://github.com/OlsOls4/countersign/releases/download/v1.0.0/countersign-demo.mp4](https://github.com/OlsOls4/countersign/releases/download/v1.0.0/countersign-demo.mp4)

### Visual assets

- Logo: `docs/assets/logo.png` (512 x 512)
- Cover: `docs/assets/cover.png` (1200 x 630)
- Demo video: [https://github.com/OlsOls4/countersign/releases/download/v1.0.0/countersign-demo.mp4](https://github.com/OlsOls4/countersign/releases/download/v1.0.0/countersign-demo.mp4) (78 seconds, narrated)

---

## Full Markdown Description

**Links:** [Repository](https://github.com/OlsOls4/countersign) | [Live demo on GitHub Pages (no wallet needed)](https://olsols4.github.io/countersign/) | [Demo video (78 seconds, narrated)](https://github.com/OlsOls4/countersign/releases/download/v1.0.0/countersign-demo.mp4)

**CounterSign is a two-sided post-quantum invoice treasury on Stellar Protocol 30.** Every supplier payment requires both the buyer's on-chain purchase order approval and the supplier's ML-DSA-44 signature. Finance teams can delegate payouts to bookkeepers or AI payment agents without giving them the ability to redirect funds or exceed approved amounts.

### The Problem

Business email compromise cost victims more than $2.9 billion ($2.95 billion) in reported losses in 2023 alone, according to the [FBI Internet Crime Complaint Center](https://www.ic3.gov/Media/PDF/AnnualReport/2023_IC3Report.pdf). A common pattern is an intercepted invoice or a fake message announcing new payment details. The finance team pays what looks like a legitimate supplier, and the money goes to an attacker.

DAOs and crypto-native finance teams face the same risk when they delegate recurring supplier payouts to bookkeepers or automated payment agents. A static address allowlist does not confirm that the supplier authorized this specific invoice, and it does not stop an inflated amount, a duplicate invoice, or an agent paying more than the approved purchase order. Blockchain payments are difficult to reverse, so these checks need to happen before funds move.

### How CounterSign Works

1. **Buyer PO cap.** The treasury admin records a single-use approval on-chain with `approve_invoice(supplier_id, invoice_id, max_amount, expiry)`. The admin can revoke an unused approval. Delegated payers cannot pay an unapproved invoice, exceed its cap, pay after expiry, or reuse a consumed approval.
2. **Supplier post-quantum signature.** The supplier signs the canonical XDR invoice with a FIPS 204 ML-DSA-44 key. Stellar Protocol 30 verifies it natively through CAP-87 (`env.crypto().ml_dsa_44_verify`). The signature covers the payout address, amount, token, deadline, invoice ID, and payment reference. Changing any signed field causes the payment to fail.
3. **Muxed payouts for reconciliation.** CounterSign supports classic muxed accounts (`M...`) and CAP-84 Soroban muxed contract addresses (`W...`), as well as standard `G...` and `C...` addresses. The muxed ID identifies the supplier's payout account, and the `InvoicePaid` event identifies the invoice.
4. **Cancellable key rotation.** A supplier proposes a new key or payout address using its current ML-DSA-44 key. The main demo suppliers use a 7-day cooling-off period, during which the buyer admin can cancel the change. Cancellation increments the rotation nonce, preventing replay of the cancelled request. Invoice and rotation signatures use separate domain-separation contexts.
5. **Single settlement.** The contract marks the invoice as paid and removes its approval before transferring tokens, which prevents duplicate payments.

### Verified Live Stellar Testnet Deployment

| Artifact | Stellar Testnet address |
| --- | --- |
| CounterSign v2 contract | [`CCKLTLYFRMXGJYDIKCHHGWZF7UQ2JRU4PLC7FQDUDP4H4NVEPO4XAVCQ`](https://stellar.expert/explorer/testnet/contract/CCKLTLYFRMXGJYDIKCHHGWZF7UQ2JRU4PLC7FQDUDP4H4NVEPO4XAVCQ) |
| Supplier Soroban Vault | [`CBRHPF27MSOFDZPEB32ETMCH6ZBEKECSPG5IHZTD23JE633TGFSULT36`](https://stellar.expert/explorer/testnet/contract/CBRHPF27MSOFDZPEB32ETMCH6ZBEKECSPG5IHZTD23JE633TGFSULT36) |
| CSUSD Stellar Asset Contract (test token) | [`CDROJ5LVZFHK4W34JWLT52NSIKGWWDTSF6QFGYO6ULIAK6OSX7WK53AH`](https://stellar.expert/explorer/testnet/contract/CDROJ5LVZFHK4W34JWLT52NSIKGWWDTSF6QFGYO6ULIAK6OSX7WK53AH) |
| Supplier Vault `W...` muxed address | `WBRHPF27MSOFDZPEB32ETMCH6ZBEKECSPG5IHZTD23JE633TGFSUKAAAAAAAAAAPUQPKE` (muxed ID 4004) |

#### Settlement, refusal, and rotation proofs

| Check | Outcome | Stellar Expert transaction |
| --- | --- | --- |
| Buyer PO approval for 2,500 CSUSD | PASS | [c3f19e17c9d9...](https://stellar.expert/explorer/testnet/tx/c3f19e17c9d95a98b6a29e6afd145dccc48968cbc4ba508b5d60fd682d6e1f2e) |
| Two-sided ML-DSA-44 payment to an `M...` account by delegated bookkeeper, 2,500 CSUSD | PASS | [c0ec1f33b9fa...](https://stellar.expert/explorer/testnet/tx/c0ec1f33b9fa6f3c15cc20a680b1b041db2ffcaef1f86179cf939bc105d2955c) |
| Buyer PO approval for the Supplier Soroban Vault payment | PASS | [f97d4141b7b7...](https://stellar.expert/explorer/testnet/tx/f97d4141b7b7a6b6d8c985589bef9c3a62e40f6376d4af918b1313d1d1205862) |
| `W...` muxed contract payment, 1,750 CSUSD into Supplier Soroban Vault | PASS | [366e8913499f...](https://stellar.expert/explorer/testnet/tx/366e8913499fbd243922c09962f9e024854d22d83ab70e4a1ac6c243fca10103) |
| Over buyer PO cap: valid supplier signature for 3,500 CSUSD against a 2,000 CSUSD cap (`#18 ExceedsApprovedCap`) | REJECTED | [2c47d8293a18...](https://stellar.expert/explorer/testnet/tx/2c47d8293a18e6390e1ef4b1b5073f113865333aded7cc071c9201893af77546) |
| Missing buyer PO approval (`#16 ApprovalRequired`) | REJECTED | [ad08263d951a...](https://stellar.expert/explorer/testnet/tx/ad08263d951ab5a3870cbac8350422fd679a6cc744a8f8fd24df2a64cd8bb300) |
| Swapped payout address (`Error(Crypto, InvalidInput)`) | REJECTED | [94e7e4772ff9...](https://stellar.expert/explorer/testnet/tx/94e7e4772ff9b27863eeaf7a45c08b9fa4e7743e87601bcfe4bb79b9aac36cfd) |
| Invoice amount inflated 10x (`Error(Crypto, InvalidInput)`) | REJECTED | [42ff060a2067...](https://stellar.expert/explorer/testnet/tx/42ff060a2067cc4a4a4c8d03a213b475cbcc14b3a376e99c12ca8eef7fe1e41b) |
| Replayed settled invoice (`#8 InvoiceAlreadyPaid`) | REJECTED | [e7aa76d0c756...](https://stellar.expert/explorer/testnet/tx/e7aa76d0c756a9dc9967ead223996afbfd3cb86ece2a27846772e8d0c981de3b) |
| Forged payout rotation (`Error(Crypto, InvalidInput)`) | REJECTED | [c76e3c2143ad...](https://stellar.expert/explorer/testnet/tx/c76e3c2143ad5119795e348abf84fd46531461a25548c2008c5d9e738754c02b) |
| Propose key rotation, nonce 0 | PASS | [4261d875df8a...](https://stellar.expert/explorer/testnet/tx/4261d875df8a606e04eca8a1749330bd8f1a56305353064bb44bbc62ab0b0f32) |
| Buyer admin cancels rotation during cooling-off | PASS | [10482e57c1f9...](https://stellar.expert/explorer/testnet/tx/10482e57c1f9220c713c1b5a485e93894c668d2acdc281614e3304ada13c745b) |
| Re-propose key rotation, nonce 1 | PASS | [b779d5f9182f...](https://stellar.expert/explorer/testnet/tx/b779d5f9182fb66f6d76b6bae6fa16ba2c7dc3dca9c59429c9ddadbf1c169f13) |
| Finalize rotation after cooling-off | PASS | [b5482cf7832c...](https://stellar.expert/explorer/testnet/tx/b5482cf7832cfc645e3677c23645df48a772e0ac4e13ef7ee750ccadc93b67cc) |
| Payment with new ML-DSA-44 key after rotation, 900 CSUSD | PASS | [ba7937eafe4c...](https://stellar.expert/explorer/testnet/tx/ba7937eafe4c6c78ab3a503a03bb673d8d122630f4bafc9e6815bc5725b5a3be) |

#### Deployment setup and simulator approvals

| Setup step | Stellar Expert transaction |
| --- | --- |
| Mint CSUSD test tokens to admin | [33af4f38ce9a...](https://stellar.expert/explorer/testnet/tx/33af4f38ce9af1e285c2352858d8b303a7ff9d54d15d5608c2af8ad4efb64eee) |
| Enable delegated bookkeeper | [22d35ffe4f5d...](https://stellar.expert/explorer/testnet/tx/22d35ffe4f5dfbcddde43d9c697bd35f6778511d469c3199f044f60c1db943a5) |
| Deposit 100,000 CSUSD into treasury | [46225f22b7bd...](https://stellar.expert/explorer/testnet/tx/46225f22b7bd3faacafe356dbef469dd747d6a8adf7daf75054ff60fbbd2abc4) |
| Register `acme_uk` with `M...` payout and 7-day cooldown | [b24d9f116252...](https://stellar.expert/explorer/testnet/tx/b24d9f1162528c572bb8bef2b9dd31b30e2d412d697bda4108a033fdf5eec8de) |
| Register `north_fab` with `W...` vault payout and 7-day cooldown | [1f3f41db9614...](https://stellar.expert/explorer/testnet/tx/1f3f41db9614212c2f719198f7aae959f9ef8431e3ab91739360138d511b9f47) |
| Register `rot_demo` with 15-second cooldown for rotation testing | [758c7cde509d...](https://stellar.expert/explorer/testnet/tx/758c7cde509dabd03bb55110cb21978a3d2cd45c80febb64d36abfe5612ba69b) |
| Simulator approval: `INV-DEMO-2026-01`, cap 2,500 CSUSD | [89958538d523...](https://stellar.expert/explorer/testnet/tx/89958538d523c9c5fe739b9548e83051c92732b0714119f84c6360cb170d8757) |
| Batch approval: `INV-BATCH-2026-01`, cap 2,500 CSUSD | [d81c08c8e76b...](https://stellar.expert/explorer/testnet/tx/d81c08c8e76bc39b41550592011d90f5833de184f8157ec641822b0b6d72e1d5) |
| Batch approval: `INV-BATCH-2026-02`, cap 2,500 CSUSD | [192a48ff2c8c...](https://stellar.expert/explorer/testnet/tx/192a48ff2c8c723e1258f8f4e0925de3acede52a1db033d71b3fc2630653e81e) |
| Batch approval: `INV-BATCH-2026-03`, cap 1,000 CSUSD | [bd72d5cda2d9...](https://stellar.expert/explorer/testnet/tx/bd72d5cda2d92ed5ff3a850e41176d0950da59b62db5b5e1c1fc5673ea1314b9) |

### Measured Protocol 30 Benchmarks

| Metric | Measured value |
| --- | --- |
| Full two-sided ML-DSA-44 payment to `M...` | 3,211,482 CPU instructions (3.21% of the 100M CPU budget) |
| Network fee for that payment | 0.00486 XLM (0.0048623 XLM exactly) |
| Two-sided payment to the `W...` Supplier Soroban Vault | 3,282,371 CPU instructions, 0.0207078 XLM |
| ML-DSA-44 public key | 1,312 bytes |
| ML-DSA-44 signature | 2,420 bytes |

The benchmark payment is the [verified two-sided settlement](https://stellar.expert/explorer/testnet/tx/c0ec1f33b9fa6f3c15cc20a680b1b041db2ffcaef1f86179cf939bc105d2955c). Full records are stored in `deployment.json` and `evidence.json`.

### How to Run in 60 Seconds

From the repository root:

```bash
npm install
npm run dev
```

Open the local URL printed by Vite. The dashboard connects directly to the deployed Stellar Testnet contract, and no wallet is needed.

1. Start with **Swap payout** to see a redirected invoice rejected.
2. Select **Over PO cap** to see a validly signed 3,500 CSUSD invoice blocked by the buyer's cap.
3. Select **Genuine invoice** to see both checks pass.
4. Open **Batch verify** and select **Load Sample 4-Invoice Batch**. The result is 1 PASS and 3 REJECTED.
5. Open **Proof ledger** and **Suppliers** to inspect real transactions and live supplier settings.

To build the production dashboard, run `npm run build` followed by `npm run preview`. To run the 18 Rust contract tests:

```bash
cargo test --manifest-path contracts/countersign/Cargo.toml
```

### Judging Criteria

- **Working product (30):** CounterSign v2 is deployed on Stellar Testnet with successful payments, recorded refusals, a completed key rotation, and a payout to a Soroban vault. Judges can run live simulations and batch verification in the browser without a wallet.
- **Innovation (25):** A single Soroban payment combines a buyer-controlled purchase order cap, native CAP-87 post-quantum supplier authorization, CAP-84 muxed contract payouts, and cancellable key rotation.
- **Market fit (25):** DAOs, startups, and finance teams that pay suppliers in stablecoins need safe ways to delegate accounts payable. CounterSign limits the damage from invoice phishing and from compromised bookkeepers or AI payment agents, while muxed IDs simplify reconciliation.
- **Code quality (20):** The repository contains a Rust Soroban contract with 18 unit tests using real ML-DSA-44 vectors, a TypeScript SDK, and a React dashboard. The contract uses checks-effects-interactions, separate signing contexts, and rotation nonces. GitHub Actions CI runs the contract tests and the frontend build. The project is MIT licensed.

### Honest Scope & Next Steps

- CounterSign is a Stellar Testnet prototype. CSUSD is a self-issued test token with no monetary value.
- The interactive dashboard runs read-only RPC simulations and does not submit transactions. The proof ledger links to the transactions that were actually submitted to Stellar Testnet.
- The live simulator's over-cap preset uses a 2,500 CSUSD approval cap. The separate recorded on-chain refusal used a 2,000 CSUSD cap. Both reject a validly signed 3,500 CSUSD invoice.
- Only supplier invoice and rotation authorizations are post-quantum. Outer Stellar transaction signatures remain Ed25519.
- The first supplier key must be verified out of band during onboarding.
- The public dashboard uses deterministic demo supplier keys so anyone can try it. Production suppliers should keep private keys in hardware security modules or a key management service.
- The rotation lifecycle was demonstrated on a separate test supplier with a 15-second cooldown. The main demo suppliers enforce 7 days.
- Next steps are an independent security audit, hardware-backed supplier signing, multisignature buyer approvals, accounting and ERP integrations, and a mainnet pilot with a small group of DAOs.

CounterSign is open source under the MIT license.
