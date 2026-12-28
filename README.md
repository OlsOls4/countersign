# CounterSign

**Your supplier emailed new payment details. Change one character and the payment stops.**

CounterSign is a supplier payment treasury on Stellar Protocol 30. Suppliers sign invoices with ML-DSA-44, and a Soroban contract verifies the signature, payout address, amount, expiry, and invoice uniqueness before releasing funds. Built for Stellar Hacks: Full Orbit.

The web dashboard opens directly in no-wallet judge mode. It reads live Stellar Testnet state and runs real contract simulations without requiring a wallet or any secrets.

## Working Product (Live on Stellar Testnet)

| Component | Contract ID | Explorer |
| --- | --- | --- |
| CounterSign treasury | `CDUDQ2ELMWRYUQ464U2DCA4DZNY3ZDTLGJBE6I3ZKMNEKISQMQMMFEFC` | [Stellar Expert](https://stellar.expert/explorer/testnet/contract/CDUDQ2ELMWRYUQ464U2DCA4DZNY3ZDTLGJBE6I3ZKMNEKISQMQMMFEFC) |
| CSUSD Stellar Asset Contract | `CDROJ5LVZFHK4W34JWLT52NSIKGWWDTSF6QFGYO6ULIAK6OSX7WK53AH` | [Stellar Expert](https://stellar.expert/explorer/testnet/contract/CDROJ5LVZFHK4W34JWLT52NSIKGWWDTSF6QFGYO6ULIAK6OSX7WK53AH) |

The recorded deployment and demonstration are in [deployment.json](deployment.json) and [evidence.json](evidence.json).

| Live testnet event | Result | Transaction |
| --- | --- | --- |
| Register acme_uk | Success | [548bf4d522...](https://stellar.expert/explorer/testnet/tx/548bf4d522d6e95d78afdd50105b6fc64defe3d7ace7e1163c72c7d621556079) |
| Register north_fab | Success | [e63b0395a0...](https://stellar.expert/explorer/testnet/tx/e63b0395a0eb4e065ff825df16bda9d060a992b61f6311525923904d606006b8) |
| Valid bookkeeper payment, 2,500 CSUSD | Success | [ab9eebab4d...](https://stellar.expert/explorer/testnet/tx/ab9eebab4d255bcb25cd07c0e2cb3f1151163e4f40d377fed2d55e76b9e50442) |
| Tampered recipient | Rejected: Error(Crypto, InvalidInput) | [adfbef94b6...](https://stellar.expert/explorer/testnet/tx/adfbef94b69afae48ca96ef99d3d6c37bae5939ae203856bc892f237ae7dde5e) |
| Tampered amount | Rejected: Error(Crypto, InvalidInput) | [a8a9bb92f3...](https://stellar.expert/explorer/testnet/tx/a8a9bb92f3a89a13830fddc9ba036d3c62261e666175846f5b08dc003a254516) |
| Replayed invoice | Rejected: Error(Contract, #8: InvoiceAlreadyPaid) | [de54f5429b...](https://stellar.expert/explorer/testnet/tx/de54f5429b3d4546d5612c24e9ead5585bf8ad069cfdef541cf753e6b17978d8) |
| Forged rotation | Rejected: Error(Crypto, InvalidInput) | [e43479e506...](https://stellar.expert/explorer/testnet/tx/e43479e50625ed4ed7d32d82083860822244b886f3bde89a7185b4ffcbc30c47) |
| Propose rotation, nonce 0 | Success | [bcf877e00b...](https://stellar.expert/explorer/testnet/tx/bcf877e00baabec566ad4fe342b206914f48b8669a0b22333fb10cee6ee24dba) |
| Finalize before cooling-off ends | Rejected in simulation: Error(Contract, #15: CooldownActive) | No transaction submitted |
| Cancel rotation | Success | [7b795ef37b...](https://stellar.expert/explorer/testnet/tx/7b795ef37b821a2ae3cfc7c6a2633c746ff2dc65bb89e5d08f2d378fa7954cd5) |
| Re-propose rotation, nonce 1 | Success | [3248a6dcae...](https://stellar.expert/explorer/testnet/tx/3248a6dcaefb7af64455da83ece4effb3beeefb179e49a22a72e5c57572cc417) |
| Finalize rotation | Success | [09a8e233d7...](https://stellar.expert/explorer/testnet/tx/09a8e233d7a2017b7275f840cc307cc1cc98f99b7c89e7ddf1c71e35647e385f) |
| Post-rotation payment, 900 CSUSD | Success | [2096ecb2f0...](https://stellar.expert/explorer/testnet/tx/2096ecb2f05489237fda2c06b18c3662af271b5c6e603ce5f8a4cc8af8e28f02) |
| Payment signed with old key | Rejected in simulation: Error(Crypto, InvalidInput) | No transaction submitted |

**Measured ML-DSA-44 cost:** the first bookkeeper payment used **3,099,918 CPU instructions (3.10M, 3.1% of the 100M budget)** and was charged **0.0046887 XLM (about 0.0047 XLM)**. The simulation estimated a resource fee of 56,232 stroops; the final charged fee was 46,887 stroops. An ML-DSA-44 public key is 1,312 bytes and a signature is 2,420 bytes.

Failed attack transactions are intentional evidence: Soroban rejected the requests, and no payment or rotation from those requests took effect. The dashboard itself only simulates calls and never submits transactions.

### Try it as a judge

1. Run `npm ci && npm run dev`, then open the local URL printed by Vite.
2. The dashboard automatically loads the treasury balance, CSUSD token balance, suppliers, rotation state, and paid invoices, then simulates a genuine signed invoice.
3. Select any of the five presets: genuine invoice, swapped payout address, tampered amount, replayed invoice, or forged key/payout change.
4. Edit invoice fields while retaining the original signature, or restore the signed fields.
5. In **Sign live in your browser**, generate a fresh ML-DSA-44 keypair. The browser fetches `signing_payload` from the live contract, signs it, verifies it locally, and simulates the payment. The local signature is valid, but the treasury rejects the unregistered key.
6. Follow the proof ledger links to Stellar Expert and inspect the supplier registry.

## Innovation (Protocol 30 ML-DSA-44 + Muxed Addresses + Role Separation)

A static allowlist answers only whether a destination is known. It does not establish that the supplier approved a specific invoice, amount, or reconciliation reference. CounterSign makes the supplier's authorization cover the entire invoice and enforces that authorization inside the treasury contract.

| Threat | Static Allowlist | Payee-Name Check | CounterSign |
| --- | --- | --- | --- |
| Swapped payout address | Partial | Partial | Stopped |
| Tampered invoice amount | No | No | Stopped |
| Invoice replay | No | No | Stopped |
| Compromised bookkeeper | Partial | Partial | Limited to valid supplier-signed invoices |
| Unauthorized address change | Partial | No | Stopped |
| Future quantum signature forgery | No | No | Protected for supplier signatures |

- **Protocol 30 ML-DSA-44:** CAP-87 lets the contract verify NIST FIPS 204 signatures on-chain. Treasuries and supplier relationships can last for many years, so adding post-quantum authorization now reduces the need to replace payment controls after cryptographically relevant quantum computers arrive. Browser signing uses `@noble/post-quantum` 0.8.1 and is compatible with the contract's verifier.
- **Muxed reconciliation:** payout addresses support G..., M..., C..., and Protocol 30 W... muxed contract addresses. The contract checks that an embedded muxed ID matches the invoice's reconciliation ID. The two initial demo suppliers use M... accounts.
- **Role separation:** the admin registers and pauses suppliers, manages bookkeepers, cancels rotations, and withdraws funds. A delegated bookkeeper can only submit payments that carry a valid supplier signature.
- **Cooling-off rotations:** a rotation must be signed by the supplier's current ML-DSA-44 key. It becomes effective only after the supplier's configured delay and a separate finalization call. The admin can cancel a pending rotation, which invalidates its nonce.

## Market Fit

Business email compromise (BEC) often involves an attacker impersonating a supplier or taking over an email thread and sending changed payment details. Finance staff may approve the invoice because the sender, branding, and invoice format look familiar. The same problem occurs with blockchain payments, where a redirected transfer is usually irreversible.

CounterSign targets:

- **SMEs** paying recurring suppliers in stablecoins, where a small finance team needs enforceable checks without building custom custody software.
- **DAOs** delegating routine payments to contributors while keeping treasury administration separate.
- **Crypto-native finance teams** that need invoice-level authorization, reconciliation references, and an auditable payment history.

Operational flow:

1. The buyer verifies a new supplier's identity and ML-DSA-44 public key through a trusted out-of-band channel.
2. The treasury admin registers the supplier, its payout address, reconciliation ID, and cooling-off period.
3. The supplier creates an invoice, obtains the canonical payload from the treasury, and signs it.
4. A bookkeeper submits the signed invoice. The contract checks authorization and pays the registered recipient once.
5. If payment details change, the supplier signs a rotation. The buyer can review and cancel it during the cooling-off period.

A production integration could connect to accounting software or an accounts-payable approval system. The current project is a testnet prototype and does not include those integrations.

## Code Quality & Security

```mermaid
flowchart LR
    S[Supplier ML-DSA-44 key] -->|Sign canonical XDR| I[Signed invoice]
    C[CounterSign Soroban treasury] -->|signing_payload| S
    I --> B[Delegated bookkeeper]
    A[Treasury admin] -->|Register suppliers, manage roles, cancel rotations| C
    B -->|pay| C
    C -->|Verify ML-DSA-44 and invoice rules| C
    C -->|Transfer once| T[CSUSD Stellar Asset Contract]
    T --> R[Supplier muxed payout address]
    W[React dashboard] -->|Read-only simulations| RPC[Stellar Testnet RPC]
    RPC --> C
```

### Canonical on-chain XDR

`signing_payload` returns Soroban XDR containing the payload version, contract address, network ID, treasury admin, supplier ID, invoice ID, token, amount, recipient, muxed ID, and expiry. Binding the contract and network prevents a signed invoice from being reused against another CounterSign deployment or another Stellar network. Rotation payloads bind the contract, network, supplier, rotation nonce, new payout, new muxed ID, new public key, and expiry.

### Domain separation and replay protection

| Action | FIPS 204 context |
| --- | --- |
| Invoice payment | `countersign/invoice/v1` |
| Key or payout rotation | `countersign/rotation/v1` |

The distinct contexts prevent a signature for one action from authorizing the other. Paid invoices are stored persistently under the pair `(supplier_id, invoice_id)` and are marked paid before the token transfer. Rotation nonces advance on both cancellation and finalization. After a key rotation, signatures from the previous key are rejected.

### Storage and TTL

Instance storage and touched persistent entries are extended to **518,400 ledgers** (approximately 30 days at five seconds per ledger) when their remaining lifetime falls below the configured extension threshold of **100,000 ledgers**. Supplier and paid-invoice records use persistent storage. Long-lived deployments should monitor storage and restore archived entries when necessary.

### Tests

**13/13 Rust unit tests pass.** The tests use real ML-DSA-44 signatures generated with `@noble/post-quantum`.

| Area | Tests |
| --- | --- |
| Successful payments | Admin payment; delegated bookkeeper payment |
| Invoice integrity | Tampered recipient; tampered amount; replayed invoice; expired invoice |
| Signature domains and roles | Wrong signing context; unauthorized caller and bookkeeper restrictions |
| Key rotation | Forged rotation; cooldown, cancellation, and finalization; old key rejected after rotation |
| Supplier and treasury controls | Inactive supplier and muxed ID mismatch; view functions and admin withdrawal |

The Rust release profile enables overflow checks. The contract has not undergone an independent security audit.

## How to run

### Prerequisites

- Node.js 22 or later and npm (tested with Node.js 24).
- Rust stable and Cargo, for contract tests.
- Optional, only for deploying your own contract: Stellar CLI and the `wasm32v1-none` Rust target.

No paid services are required. The dashboard uses the existing public testnet deployment and needs no environment file.

### Run the dashboard

```bash
npm ci
npm run dev
```

Build and preview the production site:

```bash
npm run build
npm run preview
```

The static output is in `apps/web/dist`. Vite uses `base: './'`, so the same build works on GitHub Pages, Cloudflare Pages, or a local static server.

### Run contract tests

```bash
export PATH="$HOME/.cargo/bin:$PATH"
cargo test --manifest-path contracts/countersign/Cargo.toml
```

Or use `npm run test:contract`.

### Run the live testnet demonstration

```bash
npm run demo
```

This submits real Stellar Testnet transactions using keys from `.env.local`, pays test CSUSD, and **overwrites `evidence.json`**. If `acme_uk` already exists, it registers a new supplier with a unique ID. Save the original evidence first if you want to keep it. The command requires the core package to be built, which `npm run build` or `npm run build:core` does.

### Deploy your own testnet instance

The web dashboard and tests do not need this step. To create an independent deployment:

```bash
export PATH="$HOME/.cargo/bin:$PATH"
rustup target add wasm32v1-none
npm ci
npm run build:core
npm run setup:testnet
cargo build --manifest-path contracts/countersign/Cargo.toml --target wasm32v1-none --release
node scripts/deploy-testnet.mjs
npm run demo
```

`npm run setup:testnet` creates five disposable accounts, funds them through Friendbot, and writes their keys to the ignored `.env.local` file with owner-only permissions. It refuses to overwrite an existing file. [.env.example](.env.example) lists the expected variables with empty values.

Deployment overwrites `deployment.json`. The existing demo supplier keys are public deterministic fixtures; use private, independently generated supplier keys for any production deployment.

### Repository layout

```text
contracts/countersign/   Soroban treasury contract and Rust tests
packages/core/           TypeScript SDK, encoding, and ML-DSA-44 helpers
apps/web/                React, Vite, and TypeScript dashboard
scripts/                 Testnet account setup, deployment, and demo scripts
deployment.json          Public testnet contract and account identifiers
evidence.json            Recorded live testnet evidence
```

## Honest Scope & Disclosed Limitations

- **Outer transaction signatures:** outer Stellar network transaction signatures remain Ed25519. Native post-quantum accounts are planned for 2027. CounterSign protects supplier invoice and rotation authorization with ML-DSA-44; it does not make the entire Stellar transaction post-quantum.
- **Initial trust:** initial supplier key registration requires an out-of-band check. The contract cannot determine whether an admin registered an impostor's key.
- **Demo token:** CSUSD is a self-issued testnet demo token with no real value. This deployment is for Stellar Testnet only.
- **Public demo signing keys:** the dashboard and demo script use publicly reproducible ML-DSA-44 keys for the demo suppliers, enabling a wallet-free demonstration. No Stellar account secret is included in the web build. Do not reuse these demo keys or fund this demonstration deployment with valuable assets.
- **Administrative trust:** the treasury admin can withdraw funds and pause suppliers. A compromised supplier key can authorize payments until the supplier is paused or the key is changed. A compromised bookkeeper can still submit legitimate, unpaid supplier invoices.
- **Cooling-off configuration:** `acme_uk` uses a shortened 15 second delay for demonstration purposes. `north_fab` uses 24 hours. The contract allows the admin to choose the delay at registration.
- **Invoice expiry:** the contract checks expiry before checking whether an invoice was already paid. The replay preset therefore uses a fresh signed request with the same paid invoice ID if the original invoice has expired, so the simulation still demonstrates duplicate-payment protection.
- **Storage maintenance:** persistent records need continued TTL maintenance. This prototype does not include accounting integrations, multisignature administration, or a production key-management service.

## License

[MIT](LICENSE)
