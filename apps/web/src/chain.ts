import { Account, Address, Contract, Transaction, TransactionBuilder, nativeToScVal, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import {
  CONTRACT_ERRORS, INVOICE_CONTEXT, ROTATION_CONTEXT, TESTNET_NETWORK_PASSPHRASE, TESTNET_RPC_URL,
  bytesToHex, bytesToScVal, createTestnetServer, encodeMuxedAccount, encodeMuxedContract,
  formatCsusd, generateMlDsa44Keypair, invoiceToScVal, parseCsusd, rotationRequestToScVal,
  signWithContext, verifyWithContext,
  type InvoiceInput, type MlDsa44Keypair, type PendingRotationView, type RotationRequestInput, type SupplierView,
} from "@countersign/core";
import deployment from "../../../deployment.json";
import evidence from "../../../evidence.json";

export { deployment, evidence };
export const CONTRACT = deployment.countersignContractId;
export const TOKEN = deployment.csusdTokenContractId;
export const BOOKKEEPER = deployment.accounts.bookkeeper;
export const server = createTestnetServer(TESTNET_RPC_URL);

export interface CallResult {
  ok: boolean;
  value?: any;
  error?: string;
  cpu?: number;
  fee?: number;
  ledger: number;
  elapsedMs: number;
}

// Unsigned transactions are used only for read-only simulation. Nothing is submitted.
export async function call(method: string, args: xdr.ScVal[] = [], contractId = CONTRACT): Promise<CallResult> {
  const start = performance.now();
  const tx = new TransactionBuilder(new Account(BOOKKEEPER, "0"), {
    fee: "100",
    networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
  }).addOperation(new Contract(contractId).call(method, ...args)).setTimeout(60).build();
  const sim = await server.simulateTransaction(tx);
  const elapsedMs = Math.round(performance.now() - start);
  if (rpc.Api.isSimulationError(sim)) {
    return { ok: false, error: sim.error, ledger: sim.latestLedger, elapsedMs };
  }
  if (rpc.Api.isSimulationRestore(sim)) {
    return { ok: false, error: "RPC reports that archived contract storage must be restored before this call can run.", ledger: sim.latestLedger, elapsedMs };
  }
  const resources = sim.transactionData.build().resources;
  return {
    ok: true,
    value: sim.result?.retval ? scValToNative(sim.result.retval) : undefined,
    cpu: Number(resources.instructions),
    fee: Number(sim.minResourceFee),
    ledger: sim.latestLedger,
    elapsedMs,
  };
}

export async function read<T>(method: string, args: xdr.ScVal[] = [], contractId = CONTRACT): Promise<T> {
  const r = await call(method, args, contractId);
  if (!r.ok) throw new Error(`${method}: ${r.error ?? "simulation failed"}`);
  return r.value as T;
}

export const sym = (s: string) => nativeToScVal(s, { type: "symbol" });
export const addr = (s: string) => Address.fromString(s).toScVal();

export interface PaidInvoice {
  supplierId: string;
  invoiceId: string;
  amount: string;
  hash: string;
  paid: boolean;
}

export interface LiveState {
  balance: bigint;
  sacBalance: bigint;
  decimals: number;
  suppliers: SupplierView[];
  pending: Record<string, PendingRotationView | null>;
  fingerprints: Record<string, string>;
  invoices: PaidInvoice[];
  admin: string;
  token: string;
  bookkeeperEnabled: boolean;
  ledger: number;
  protocol: string;
  updatedAt: number;
  clockOffset: number;
}

export async function checkPaid(supplierId: string, invoiceId: string): Promise<boolean> {
  return Boolean(await read<boolean>("is_invoice_paid", [sym(supplierId), nativeToScVal(invoiceId, { type: "string" })]));
}

export async function loadLive(): Promise<LiveState> {
  const network = await server.getNetwork();
  if (network.passphrase !== TESTNET_NETWORK_PASSPHRASE) throw new Error("RPC endpoint is not Stellar Testnet.");
  const d = evidence.demoRun;
  const known = [
    { supplierId: d.registerSupplier.supplierId, invoiceId: d.validInvoicePayment.invoiceId, amount: d.validInvoicePayment.amountCsusd, hash: d.validInvoicePayment.hash },
    { supplierId: d.registerSupplier.supplierId, invoiceId: d.rotationLifecycle.postRotationPayWithNewKey.invoiceId, amount: d.rotationLifecycle.postRotationPayWithNewKey.amountCsusd, hash: d.rotationLifecycle.postRotationPayWithNewKey.hash },
  ];
  const [balance, sacBalance, decimals, suppliers, config, bookkeeperEnabled, latest, paid] = await Promise.all([
    read<bigint>("treasury_balance"),
    read<bigint>("balance", [addr(CONTRACT)], TOKEN),
    read<number>("decimals", [], TOKEN),
    read<SupplierView[]>("list_suppliers"),
    read<{ admin: string; token: string }>("get_config"),
    read<boolean>("is_bookkeeper", [addr(BOOKKEEPER)]),
    server.getLatestLedger(),
    Promise.all(known.map(i => checkPaid(i.supplierId, i.invoiceId))),
  ]);
  const [pendingEntries, fingerprintEntries] = await Promise.all([
    Promise.all(suppliers.map(async s => [s.supplier_id, (await read<PendingRotationView | null>("get_pending_rotation", [sym(s.supplier_id)])) ?? null] as const)),
    Promise.all(suppliers.map(async s => [s.supplier_id, await fingerprint(s.pk)] as const)),
  ]);
  return {
    balance: BigInt(balance),
    sacBalance: BigInt(sacBalance),
    decimals: Number(decimals),
    suppliers,
    pending: Object.fromEntries(pendingEntries),
    fingerprints: Object.fromEntries(fingerprintEntries),
    invoices: known.map((i, n) => ({ ...i, paid: paid[n] })),
    admin: config.admin,
    token: config.token,
    bookkeeperEnabled: Boolean(bookkeeperEnabled),
    ledger: latest.sequence,
    protocol: String(network.protocolVersion),
    updatedAt: Date.now(),
    clockOffset: Number(latest.closeTime) * 1000 - Date.now(),
  };
}

export async function fingerprint(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
  return bytesToHex(new Uint8Array(digest));
}

// These deterministic fixtures are already public in scripts/demo-testnet.mjs.
// They are only for the zero-value testnet demo and cannot sign Stellar transactions.
let demoKeys: MlDsa44Keypair[] | undefined;
export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}
export function demoKeyFor(supplier: SupplierView): MlDsa44Keypair | null {
  demoKeys ??= [0x31, 0x32, 0x33].map(n => generateMlDsa44Keypair(new Uint8Array(32).fill(n)));
  return demoKeys.find(k => equalBytes(k.publicKey, new Uint8Array(supplier.pk))) ?? null;
}

export type Preset = "genuine" | "recipient" | "amount" | "replay" | "rotation";

export const PRESETS: { id: Preset; title: string; short: string; description: string }[] = [
  { id: "genuine", title: "Genuine ML-DSA-44 Signed Invoice", short: "Genuine invoice", description: "The supplier signs the invoice. The payout address and amount are unchanged." },
  { id: "recipient", title: "Phishing Attack: Swap Payout Address", short: "Swap payout", description: "An intercepted email replaces the payout address but keeps the supplier's original signature." },
  { id: "amount", title: "Tampered Amount", short: "Tamper amount", description: "The invoice amount is multiplied by ten while the supplier's original signature is retained." },
  { id: "replay", title: "Replay Already-Paid Invoice", short: "Replay invoice", description: "An invoice ID that the treasury has already settled is submitted again." },
  { id: "rotation", title: "Forged Key/Payout Change", short: "Forge rotation", description: "An attacker signs a payout and key change with their own ML-DSA-44 key." },
];

export interface Fields {
  supplierId: string;
  invoiceId: string;
  amount: string;
  recipient: string;
  muxedId: string;
  expiry: string;
}

export interface Signed {
  signature: Uint8Array;
  payload: Uint8Array;
  fields: Fields;
  signer: string;
  context: string;
  nonce?: bigint;
  newPk?: Uint8Array;
}

export interface Scenario {
  preset: Preset;
  fields: Fields;
  signed: Signed;
  note?: string;
}

export interface Verdict {
  result: CallResult;
  payload: Uint8Array;
  context: string;
  method: string;
  localValid: boolean | null;
  signedPayload: Uint8Array;
  signature: Uint8Array;
  time: number;
}

export function uniqueId(prefix = "WEB"): string {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  return `${prefix}-${new Date().getUTCFullYear()}-${bytesToHex(bytes).toUpperCase()}`;
}

export function baseFields(s: SupplierView, live: LiveState): Fields {
  return {
    supplierId: s.supplier_id,
    invoiceId: uniqueId(),
    amount: "1250.00",
    recipient: s.payout,
    muxedId: String(s.muxed_id),
    expiry: String(Math.floor((Date.now() + live.clockOffset) / 1000) + 3600),
  };
}

export function attackerAddress(muxedId: bigint): string {
  return encodeMuxedContract(TOKEN, muxedId);
}

function uint(value: string, label: string): bigint {
  if (!/^\d+$/.test(value.trim())) throw new Error(`${label} must be a non-negative whole number.`);
  const n = BigInt(value.trim());
  if (n > 18446744073709551615n) throw new Error(`${label} exceeds the u64 limit.`);
  return n;
}

export function toInvoice(f: Fields): InvoiceInput {
  if (!f.invoiceId.trim()) throw new Error("Enter an invoice ID.");
  if (!/^[A-Za-z0-9_]{1,32}$/.test(f.supplierId)) throw new Error("Invalid supplier ID.");
  if (!/^\d+(\.\d{1,7})?$/.test(f.amount.trim())) throw new Error("Enter a CSUSD amount with up to 7 decimal places.");
  const amount = parseCsusd(f.amount);
  if (amount >= (1n << 127n)) throw new Error("Amount is too large.");
  try { Address.fromString(f.recipient.trim()); } catch { throw new Error("Enter a valid Stellar payout address (G..., M..., C..., or W...)."); }
  return {
    supplierId: f.supplierId,
    invoiceId: f.invoiceId,
    token: TOKEN,
    amount,
    recipient: f.recipient.trim(),
    muxedId: uint(f.muxedId, "Muxed ID"),
    expiry: uint(f.expiry, "Expiry"),
  };
}

export async function invoicePayload(f: Fields): Promise<Uint8Array> {
  return new Uint8Array(await read<Uint8Array>("signing_payload", [invoiceToScVal(toInvoice(f))]));
}

function rotationFor(f: Fields, nonce: bigint, newPk: Uint8Array): RotationRequestInput {
  const inv = toInvoice({ ...f, amount: "1" });
  return {
    supplierId: f.supplierId,
    nonce,
    newPayout: inv.recipient,
    newMuxedId: inv.muxedId,
    newPk,
    expiry: inv.expiry,
  };
}

export function supplierFor(live: LiveState, id: string): SupplierView {
  const s = live.suppliers.find(x => x.supplier_id === id);
  if (!s) throw new Error(`Supplier ${id} is not registered.`);
  return s;
}

export async function signSupplier(fields: Fields, live: LiveState): Promise<Signed> {
  const s = supplierFor(live, fields.supplierId);
  const key = demoKeyFor(s);
  if (!key) throw new Error("This supplier's current key is not one of the public demo keys. Use the browser signing lab or a supplier-held key.");
  const payload = await invoicePayload(fields);
  return {
    signature: signWithContext(payload, key.secretKey, INVOICE_CONTEXT),
    payload, fields: { ...fields }, signer: "Registered demo supplier", context: INVOICE_CONTEXT,
  };
}

async function originalReplay(invoice: PaidInvoice): Promise<Scenario | null> {
  try {
    const tx = await server.getTransaction(invoice.hash);
    if (tx.status !== "SUCCESS" || !tx.envelopeXdr) return null;
    const parsed = new Transaction(tx.envelopeXdr, TESTNET_NETWORK_PASSPHRASE);
    for (const op of parsed.operations) {
      if (op.type !== "invokeHostFunction") continue;
      const fn: any = op.func;
      const args: xdr.ScVal[] | undefined = fn.invokeContract?.args;
      if (!args || args.length < 3) continue;
      const inv = scValToNative(args[1]);
      if (Number(inv.expiry) <= Math.floor(Date.now() / 1000) + 10) return null;
      const recipient = typeof inv.recipient === "string" ? inv.recipient : Address.fromScVal(args[1]).toString();
      const fields: Fields = {
        supplierId: String(inv.supplier_id),
        invoiceId: String(inv.invoice_id),
        amount: formatCsusd(BigInt(inv.amount)),
        recipient,
        muxedId: String(inv.muxed_id),
        expiry: String(inv.expiry),
      };
      const payload = await invoicePayload(fields);
      return {
        preset: "replay",
        fields,
        signed: {
          signature: new Uint8Array(scValToNative(args[2])),
          payload, fields: { ...fields }, signer: "Original settled transaction", context: INVOICE_CONTEXT,
        },
        note: "Resubmitting the exact invoice and signature recorded in the original settled transaction.",
      };
    }
  } catch {
    // Fall back to a fresh signature over the same paid invoice ID.
  }
  return null;
}

export async function makeScenario(preset: Preset, live: LiveState, supplierId: string): Promise<Scenario> {
  if (preset === "replay") {
    const recent = [...live.invoices].reverse();
    const paid = recent.find(i => i.paid && i.supplierId === supplierId)
      ?? recent.find(i => i.paid);
    if (!paid) throw new Error("No previously paid demo invoice was found on chain.");
    const original = await originalReplay(paid);
    if (original) return original;
    const s = supplierFor(live, paid.supplierId);
    const fields = { ...baseFields(s, live), invoiceId: paid.invoiceId, amount: paid.amount };
    const signed = await signSupplier(fields, live);
    return {
      preset, fields, signed,
      note: "The original invoice has expired or is no longer available from RPC. This request reuses its paid invoice ID with a fresh expiry, isolating the contract's replay check.",
    };
  }

  const s = supplierFor(live, supplierId);
  const fields = baseFields(s, live);
  if (preset === "rotation") {
    const attacker = generateMlDsa44Keypair();
    const muxedId = 9999n;
    const changed = {
      ...fields,
      recipient: encodeMuxedAccount(deployment.accounts.admin, muxedId),
      muxedId: String(muxedId),
    };
    const nonce = BigInt(s.rotation_nonce);
    const req = rotationFor(changed, nonce, attacker.publicKey);
    const payload = new Uint8Array(await read<Uint8Array>("rotation_payload", [rotationRequestToScVal(req)]));
    return {
      preset, fields: changed,
      signed: {
        signature: signWithContext(payload, attacker.secretKey, ROTATION_CONTEXT),
        payload, fields: { ...changed }, signer: "Unregistered attacker key", context: ROTATION_CONTEXT,
        nonce, newPk: attacker.publicKey,
      },
    };
  }

  const signed = await signSupplier(fields, live);
  if (preset === "recipient") {
    return { preset, signed, fields: { ...fields, recipient: attackerAddress(BigInt(s.muxed_id)) } };
  }
  if (preset === "amount") {
    return { preset, signed, fields: { ...fields, amount: "12500.00" } };
  }
  return { preset, signed, fields };
}

export async function simulatePayment(fields: Fields, signature: Uint8Array, live: LiveState, signedPayload: Uint8Array): Promise<Verdict> {
  const inv = toInvoice(fields);
  const payload = await invoicePayload(fields);
  const result = await call("pay", [addr(BOOKKEEPER), invoiceToScVal(inv), bytesToScVal(signature)]);
  const s = live.suppliers.find(x => x.supplier_id === fields.supplierId);
  let localValid: boolean | null = null;
  if (s) {
    try { localValid = verifyWithContext(signature, payload, new Uint8Array(s.pk), INVOICE_CONTEXT); }
    catch { localValid = false; }
  }
  return { result, payload, context: INVOICE_CONTEXT, method: "pay", localValid, signedPayload, signature, time: Date.now() };
}

export async function simulateScenario(sc: Scenario, live: LiveState): Promise<Verdict> {
  if (sc.preset !== "rotation") return simulatePayment(sc.fields, sc.signed.signature, live, sc.signed.payload);
  const req = rotationFor(sc.fields, sc.signed.nonce!, sc.signed.newPk!);
  const encoded = rotationRequestToScVal(req);
  const payload = new Uint8Array(await read<Uint8Array>("rotation_payload", [encoded]));
  const result = await call("propose_rotation", [encoded, bytesToScVal(sc.signed.signature)]);
  const s = supplierFor(live, sc.fields.supplierId);
  let localValid = false;
  try { localValid = verifyWithContext(sc.signed.signature, payload, new Uint8Array(s.pk), ROTATION_CONTEXT); } catch { /* invalid signature */ }
  return { result, payload, context: ROTATION_CONTEXT, method: "propose_rotation", localValid, signedPayload: sc.signed.payload, signature: sc.signed.signature, time: Date.now() };
}

export function errorDetails(error?: string): { raw: string; name: string; explanation: string } {
  const text = error ?? "Unknown error";
  const contract = text.match(/Error\(Contract,\s*#(\d+)\)/);
  if (contract) {
    const code = Number(contract[1]);
    const name = CONTRACT_ERRORS[code] ?? "Unknown";
    const explanations: Record<number, string> = {
      1: "The caller is neither the treasury admin nor an enabled bookkeeper.",
      3: "The supplier is not registered with this treasury.",
      4: "The treasury admin has paused this supplier.",
      5: "The invoice amount must be greater than zero.",
      6: "The invoice uses a different token from the treasury token.",
      7: "The invoice expiry has passed.",
      8: "This supplier's invoice ID has already been paid. The treasury will not pay it twice.",
      9: "The recipient does not match the supplier's registered payout address.",
      10: "The reconciliation ID does not match the registered payout details.",
      12: "The rotation nonce is no longer current.",
      13: "A rotation is already pending for this supplier.",
      15: "The cooling-off period has not ended.",
    };
    return { raw: `HostError: Error(Contract, #${code})`, name: `ContractError #${code}: ${name}`, explanation: explanations[code] ?? "The treasury contract rejected this request." };
  }
  if (text.includes("Error(Crypto, InvalidInput)")) {
    return { raw: "HostError: Error(Crypto, InvalidInput)", name: "ML-DSA-44 signature verification failed", explanation: "The signature does not authorize these exact fields under the supplier's registered key and this action's context." };
  }
  return { raw: text.split("\n")[0], name: "Simulation rejected", explanation: "The Soroban RPC did not accept this request." };
}

export function short(value: string, head = 7, tail = 5): string {
  return value.length > head + tail + 3 ? `${value.slice(0, head)}...${value.slice(-tail)}` : value;
}

export function money(value: bigint): string {
  const [whole, frac = ""] = formatCsusd(value).split(".");
  return `${BigInt(whole).toLocaleString("en-GB")}.${frac.padEnd(2, "0")}`;
}

export function duration(seconds: number): string {
  const n = Math.max(0, Math.ceil(seconds));
  if (n < 60) return `${n}s`;
  if (n < 3600) return `${Math.floor(n / 60)}m ${n % 60}s`;
  if (n < 86400 || n % 86400 === 0) {
    if (n % 86400 === 0) return `${n / 86400 * 24}h`;
    return `${Math.floor(n / 3600)}h ${Math.floor((n % 3600) / 60)}m`;
  }
  return `${Math.floor(n / 86400)}d ${Math.floor((n % 86400) / 3600)}h`;
}

export function dateTime(seconds: number | bigint): string {
  return new Date(Number(seconds) * 1000).toLocaleString("en-GB", {
    day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
    timeZone: "UTC", hour12: false,
  }) + " UTC";
}

export const txUrl = (hash: string) => `https://stellar.expert/explorer/testnet/tx/${hash}`;
export const contractUrl = (id: string) => `https://stellar.expert/explorer/testnet/contract/${id}`;
export const accountUrl = (id: string) => `https://stellar.expert/explorer/testnet/account/${id}`;
