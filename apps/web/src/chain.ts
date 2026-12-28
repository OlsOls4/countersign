import {
  Address,
  Contract,
  Transaction,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import {
  CONTRACT_ERRORS,
  INVOICE_CONTEXT,
  ROTATION_CONTEXT,
  TESTNET_NETWORK_PASSPHRASE,
  bytesToHex,
  bytesToScVal,
  encodeMuxedAccount,
  encodeMuxedContract,
  formatCsusd,
  generateMlDsa44Keypair,
  invoiceToScVal,
  parseContractError,
  parseCsusd,
  rotationRequestToScVal,
  signWithContext,
  stellarExpertContractUrl,
  stellarExpertTxUrl,
  verifyWithContext,
  withRpcTimeout,
  type InvoiceApprovalView,
  type InvoiceInput,
  type MlDsa44Keypair,
  type PendingRotationView,
  type RotationRequestInput,
  type SupplierView,
} from "@countersign/core";
import deployment from "../../../deployment.json";
import evidence from "../../../evidence.json";

export { deployment, evidence };
export const CONTRACT = deployment.countersignContractId;
export const VAULT_CONTRACT = deployment.supplierVaultContractId;
export const TOKEN = deployment.csusdTokenContractId;
export const BOOKKEEPER = deployment.accounts.bookkeeper;
export const ADMIN = deployment.accounts.admin;
export const RPC_URL = deployment.rpcUrl;
export const server = new rpc.Server(RPC_URL);

export const txUrl = stellarExpertTxUrl;
export const contractUrl = stellarExpertContractUrl;

export const DEMO_INVOICE_ID = "INV-DEMO-2026-01";
export const DEMO_PO_CAP = "2500.00";

export const DEMO_KEYS: Record<string, MlDsa44Keypair> = {
  pk1: generateMlDsa44Keypair(new Uint8Array(32).fill(0x31)),
  pk2: generateMlDsa44Keypair(new Uint8Array(32).fill(0x32)),
  pk3: generateMlDsa44Keypair(new Uint8Array(32).fill(0x33)),
};

export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export function demoKeyFor(s: SupplierView): MlDsa44Keypair | null {
  const pk = new Uint8Array(s.pk);
  for (const k of Object.values(DEMO_KEYS)) if (equalBytes(pk, k.publicKey)) return k;
  return null;
}

export function money(stroops: bigint): string {
  const s = formatCsusd(stroops);
  const [w, f = "00"] = s.split(".");
  return Number(w).toLocaleString("en-GB") + "." + f.padEnd(2, "0");
}

export function short(v: string, a = 8, b = 6): string {
  return v.length > a + b + 3 ? `${v.slice(0, a)}...${v.slice(-b)}` : v;
}

export function duration(sec: number): string {
  if (sec <= 0) return "Ready now";
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  if (d) return h ? `${d}d ${h}h` : `${d}d`;
  if (h) return m ? `${h}h ${m}m` : `${h}h`;
  return m ? `${m}m ${s}s` : `${s}s`;
}

export function dateTime(unixSec: number | bigint): string {
  const d = new Date(Number(unixSec) * 1000);
  return Number.isNaN(d.getTime())
    ? String(unixSec)
    : d.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }) + " UTC";
}

export interface CallResult<T = unknown> {
  ok: boolean;
  value?: T;
  error?: string;
  code?: string;
  cpu?: number;
  fee?: number;
}

export async function simulate<T = unknown>(
  method: string,
  args: xdr.ScVal[],
  source = BOOKKEEPER,
  contractId = CONTRACT,
): Promise<CallResult<T>> {
  const account = await withRpcTimeout(server.getAccount(source), `getAccount(${method})`);
  const tx = new TransactionBuilder(account, {
    fee: "100000",
    networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
  })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(60)
    .build();
  const sim = await withRpcTimeout(server.simulateTransaction(tx), `simulate(${method})`);
  if (!rpc.Api.isSimulationSuccess(sim)) {
    const error = "error" in sim ? String(sim.error) : "Simulation failed";
    return { ok: false, error, code: parseContractError(error) };
  }
  const built: any = sim.transactionData.build();
  const cpu = Number(built?.resources?.instructions ?? 0);
  const fee = Number(sim.minResourceFee ?? 0);
  const value = sim.result?.retval ? (scValToNative(sim.result.retval) as T) : undefined;
  return { ok: true, value, cpu, fee };
}

async function read<T>(method: string, args: xdr.ScVal[] = [], contractId = CONTRACT): Promise<T> {
  const r = await simulate<T>(method, args, BOOKKEEPER, contractId);
  if (!r.ok) throw new Error(r.code || r.error || `${method} failed`);
  return r.value as T;
}

export interface PaidInvoice {
  supplierId: string;
  invoiceId: string;
  amount: string;
  recipient: string;
  hash: string;
  paid: boolean;
}

export interface LiveState {
  protocol: number;
  ledger: number;
  ledgerTime: number;
  clockOffset: number;
  balance: bigint;
  sacBalance: bigint;
  vaultBalance: bigint;
  suppliers: SupplierView[];
  pending: Record<string, PendingRotationView | null>;
  bookkeeperEnabled: boolean;
  invoices: PaidInvoice[];
  loadedAt: number;
}

export function evidencePaidInvoices(): Omit<PaidInvoice, "paid">[] {
  const d: any = evidence.demoRun;
  const rows: Omit<PaidInvoice, "paid">[] = [];
  if (d.validInvoicePayment?.invoiceId) {
    rows.push({
      supplierId: d.validInvoicePayment.supplierId || d.registerSupplier?.supplierId || "acme_uk",
      invoiceId: d.validInvoicePayment.invoiceId,
      amount: d.validInvoicePayment.amountCsusd,
      recipient: d.validInvoicePayment.recipientMuxed,
      hash: d.validInvoicePayment.hash,
    });
  }
  if (d.validMuxedContractPayment?.invoiceId) {
    rows.push({
      supplierId: d.validMuxedContractPayment.supplierId || "north_fab",
      invoiceId: d.validMuxedContractPayment.invoiceId,
      amount: d.validMuxedContractPayment.amountCsusd,
      recipient: d.validMuxedContractPayment.recipientMuxedW,
      hash: d.validMuxedContractPayment.hash,
    });
  }
  const post = d.rotationLifecycle?.postRotationPayWithNewKey;
  if (post?.invoiceId) {
    rows.push({
      supplierId: d.rotationLifecycle?.supplierId || "rot_demo",
      invoiceId: post.invoiceId,
      amount: post.amountCsusd,
      recipient: post.newRecipientMuxed,
      hash: post.hash,
    });
  }
  return rows;
}

export async function loadLive(): Promise<LiveState> {
  const [latest, balance, sacBalance, vaultBalance, suppliers, bookkeeperEnabled] = await Promise.all([
    withRpcTimeout(server.getLatestLedger(), "getLatestLedger"),
    read<bigint>("treasury_balance"),
    read<bigint>("balance", [Address.fromString(CONTRACT).toScVal()], TOKEN),
    read<bigint>("balance", [Address.fromString(VAULT_CONTRACT).toScVal()], TOKEN).catch(() => 0n),
    read<SupplierView[]>("list_suppliers"),
    read<boolean>("is_bookkeeper", [Address.fromString(BOOKKEEPER).toScVal()]),
  ]);
  const paidSeed = evidencePaidInvoices();
  const [pendingList, paidList] = await Promise.all([
    Promise.all(
      suppliers.map((s) =>
        read<PendingRotationView | null>("get_pending_rotation", [
          nativeToScVal(s.supplier_id, { type: "symbol" }),
        ]),
      ),
    ),
    Promise.all(paidSeed.map((i) => checkPaid(i.supplierId, i.invoiceId))),
  ]);
  const pending: Record<string, PendingRotationView | null> = {};
  suppliers.forEach((s, i) => {
    pending[s.supplier_id] = pendingList[i] ?? null;
  });
  const ledgerTime = latest.closeTime ? Number(latest.closeTime) * 1000 : Date.now();
  return {
    protocol: Number(latest.protocolVersion),
    ledger: latest.sequence,
    ledgerTime,
    clockOffset: ledgerTime - Date.now(),
    balance: BigInt(balance ?? 0),
    sacBalance: BigInt(sacBalance ?? 0),
    vaultBalance: BigInt(vaultBalance ?? 0),
    suppliers,
    pending,
    bookkeeperEnabled,
    invoices: paidSeed.map((i, idx) => ({ ...i, paid: paidList[idx] })),
    loadedAt: Date.now(),
  };
}

export async function checkPaid(supplierId: string, invoiceId: string): Promise<boolean> {
  return read<boolean>("is_invoice_paid", [
    nativeToScVal(supplierId, { type: "symbol" }),
    nativeToScVal(invoiceId, { type: "string" }),
  ]);
}

export async function checkApproval(
  supplierId: string,
  invoiceId: string,
): Promise<InvoiceApprovalView | null> {
  const val = await read<InvoiceApprovalView | null>("get_approval", [
    nativeToScVal(supplierId, { type: "symbol" }),
    nativeToScVal(invoiceId, { type: "string" }),
  ]);
  if (!val) return null;
  return {
    max_amount: BigInt(val.max_amount),
    expiry: BigInt(val.expiry),
    active: Boolean(val.active),
  };
}

export type Preset = "recipient" | "cap" | "amount" | "replay" | "rotation" | "genuine";

export const PRESETS: { id: Preset; title: string; short: string; description: string; isAttack: boolean }[] = [
  {
    id: "recipient",
    title: "Phishing Attack: Swapped Payout Address",
    short: "Swap payout",
    description: "An intercepted email replaces the payout address while keeping the supplier's original signature.",
    isAttack: true,
  },
  {
    id: "cap",
    title: "Over Buyer PO Cap",
    short: "Over PO cap",
    description: "Valid supplier ML-DSA-44 signature for 3,500 CSUSD, but your on-chain PO cap for this invoice is 2,500 CSUSD.",
    isAttack: true,
  },
  {
    id: "amount",
    title: "Tampered Amount",
    short: "Tamper amount",
    description: "The invoice amount is inflated from 2,500 to 25,000 CSUSD while reusing the supplier's original signature.",
    isAttack: true,
  },
  {
    id: "replay",
    title: "Replay Already-Paid Invoice",
    short: "Replay invoice",
    description: "An invoice ID that the treasury already settled on-chain is submitted a second time.",
    isAttack: true,
  },
  {
    id: "rotation",
    title: "Forged Key/Payout Change",
    short: "Forge rotation",
    description: "An attacker signs a supplier payout and key change with their own unregistered ML-DSA-44 key.",
    isAttack: true,
  },
  {
    id: "genuine",
    title: "Genuine Two-Sided Invoice",
    short: "Genuine invoice",
    description: "Within your on-chain 2,500 CSUSD PO cap AND validly signed by the registered supplier's ML-DSA-44 key.",
    isAttack: false,
  },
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

export interface ProofEvidence {
  label: string;
  hash: string;
  url: string;
  cpu?: number;
  feeXlm?: string;
}

export interface Verdict {
  result: CallResult;
  payload: Uint8Array;
  context: string;
  method: string;
  localValid: boolean | null;
  signedPayload: Uint8Array;
  signature: Uint8Array;
  approval: InvoiceApprovalView | null;
  alreadyPaid: boolean;
  time: number;
}

export function proofForPreset(preset: Preset): ProofEvidence | null {
  const d: any = evidence.demoRun;
  const payMetrics = evidence.metrics?.mlDsa44Pay;
  const map: Record<Preset, ProofEvidence | null> = {
    genuine: d.validInvoicePayment?.hash
      ? {
          label: "Verified two-sided payment tx",
          hash: d.validInvoicePayment.hash,
          url: d.validInvoicePayment.url,
          cpu: d.validInvoicePayment.cpuInstructions ?? payMetrics?.cpuInstructions,
          feeXlm: d.validInvoicePayment.feeChargedXlm ?? payMetrics?.feeChargedXlm,
        }
      : null,
    recipient: d.tamperedRecipientRefusal?.onChainFailedTx?.hash
      ? {
          label: "Verified on-chain refusal tx",
          hash: d.tamperedRecipientRefusal.onChainFailedTx.hash,
          url: d.tamperedRecipientRefusal.onChainFailedTx.url,
          cpu: payMetrics?.cpuInstructions,
          feeXlm: payMetrics?.feeChargedXlm,
        }
      : null,
    cap: d.exceedsApprovedCapRefusal?.onChainFailedTx?.hash
      ? {
          label: "Verified PO-cap refusal tx",
          hash: d.exceedsApprovedCapRefusal.onChainFailedTx.hash,
          url: d.exceedsApprovedCapRefusal.onChainFailedTx.url,
          cpu: payMetrics?.cpuInstructions,
          feeXlm: payMetrics?.feeChargedXlm,
        }
      : null,
    amount: d.tamperedAmountRefusal?.onChainFailedTx?.hash
      ? {
          label: "Verified on-chain refusal tx",
          hash: d.tamperedAmountRefusal.onChainFailedTx.hash,
          url: d.tamperedAmountRefusal.onChainFailedTx.url,
          cpu: payMetrics?.cpuInstructions,
          feeXlm: payMetrics?.feeChargedXlm,
        }
      : null,
    replay: d.replayedInvoiceRefusal?.onChainFailedTx?.hash
      ? {
          label: "Verified replay refusal tx",
          hash: d.replayedInvoiceRefusal.onChainFailedTx.hash,
          url: d.replayedInvoiceRefusal.onChainFailedTx.url,
          cpu: payMetrics?.cpuInstructions,
          feeXlm: payMetrics?.feeChargedXlm,
        }
      : null,
    rotation: d.forgedRotationRefusal?.onChainFailedTx?.hash
      ? {
          label: "Verified forged-rotation refusal tx",
          hash: d.forgedRotationRefusal.onChainFailedTx.hash,
          url: d.forgedRotationRefusal.onChainFailedTx.url,
          cpu: payMetrics?.cpuInstructions,
          feeXlm: payMetrics?.feeChargedXlm,
        }
      : null,
  };
  return map[preset] ?? null;
}

export function uniqueId(prefix = "WEB"): string {
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  return `${prefix}-${new Date().getUTCFullYear()}-${bytesToHex(bytes).toUpperCase()}`;
}

export function baseFields(s: SupplierView, live: LiveState, invoiceId = DEMO_INVOICE_ID, amount = "2500.00"): Fields {
  return {
    supplierId: s.supplier_id,
    invoiceId,
    amount,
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
  if (amount >= 1n << 127n) throw new Error("Amount is too large.");
  try {
    Address.fromString(f.recipient.trim());
  } catch {
    throw new Error("Enter a valid Stellar payout address (G..., M..., C..., or W...).");
  }
  return {
    supplierId: f.supplierId,
    invoiceId: f.invoiceId,
    token: TOKEN,
    amount,
    recipient: f.recipient.trim(),
    muxedId: uint(f.muxedId, "Payment reference (muxed ID)"),
    expiry: uint(f.expiry, "Payment deadline"),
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
  const s = live.suppliers.find((x) => x.supplier_id === id);
  if (!s) throw new Error(`Supplier ${id} is not registered.`);
  return s;
}

export async function signSupplier(fields: Fields, live: LiveState): Promise<Signed> {
  const s = supplierFor(live, fields.supplierId);
  const key = demoKeyFor(s);
  if (!key) {
    throw new Error("This supplier's current key is not one of the public demo keys.");
  }
  const payload = await invoicePayload(fields);
  return {
    signature: signWithContext(payload, key.secretKey, INVOICE_CONTEXT),
    payload,
    fields: { ...fields },
    signer: "Registered demo supplier",
    context: INVOICE_CONTEXT,
  };
}

async function originalReplay(invoice: PaidInvoice): Promise<Scenario | null> {
  try {
    const tx = await withRpcTimeout(server.getTransaction(invoice.hash), "getTransaction(replay)");
    if (tx.status !== "SUCCESS" || !tx.envelopeXdr) return null;
    const parsed = new Transaction(tx.envelopeXdr, TESTNET_NETWORK_PASSPHRASE);
    for (const op of parsed.operations) {
      if (op.type !== "invokeHostFunction") continue;
      const fn: any = op.func;
      const args: xdr.ScVal[] | undefined = fn.invokeContract?.args;
      if (!args || args.length < 3) continue;
      const inv = scValToNative(args[1]);
      if (Number(inv.expiry) <= Math.floor(Date.now() / 1000) + 10) return null;
      const recipient =
        typeof inv.recipient === "string" ? inv.recipient : Address.fromScVal(args[1]).toString();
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
          payload,
          fields: { ...fields },
          signer: "Original settled transaction",
          context: INVOICE_CONTEXT,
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
    const paid = recent.find((i) => i.paid && i.supplierId === supplierId) ?? recent.find((i) => i.paid);
    if (!paid) throw new Error("No previously paid demo invoice was found on chain.");
    const original = await originalReplay(paid);
    if (original) return original;
    const s = supplierFor(live, paid.supplierId);
    const fields = baseFields(s, live, paid.invoiceId, paid.amount);
    const signed = await signSupplier(fields, live);
    return {
      preset,
      fields,
      signed,
      note: "Reusing the settled invoice ID with a fresh deadline to isolate the contract's replay guard.",
    };
  }

  const s = supplierFor(live, supplierId);
  if (preset === "rotation") {
    const fields = baseFields(s, live);
    const attacker = generateMlDsa44Keypair();
    const muxedId = 9999n;
    const changed = {
      ...fields,
      recipient: encodeMuxedAccount(deployment.accounts.admin, muxedId),
      muxedId: String(muxedId),
    };
    const nonce = BigInt(s.rotation_nonce);
    const req = rotationFor(changed, nonce, attacker.publicKey);
    const payload = new Uint8Array(
      await read<Uint8Array>("rotation_payload", [rotationRequestToScVal(req)]),
    );
    return {
      preset,
      fields: changed,
      signed: {
        signature: signWithContext(payload, attacker.secretKey, ROTATION_CONTEXT),
        payload,
        fields: { ...changed },
        signer: "Unregistered attacker key",
        context: ROTATION_CONTEXT,
        nonce,
        newPk: attacker.publicKey,
      },
    };
  }

  if (preset === "cap") {
    // Supplier validly signs 3,500 CSUSD on INV-DEMO-2026-01 (buyer PO cap is 2,500 CSUSD)
    const fields = baseFields(s, live, DEMO_INVOICE_ID, "3500.00");
    const signed = await signSupplier(fields, live);
    return {
      preset,
      fields,
      signed,
      note: "Supplier signature is genuine, but the invoice amount exceeds the buyer's on-chain 2,500.00 CSUSD PO cap.",
    };
  }

  const fields = baseFields(s, live, DEMO_INVOICE_ID, "2500.00");
  const signed = await signSupplier(fields, live);
  if (preset === "recipient") {
    return {
      preset,
      fields: { ...fields, recipient: attackerAddress(BigInt(fields.muxedId)) },
      signed,
    };
  }
  if (preset === "amount") {
    return {
      preset,
      fields: { ...fields, amount: "25000.00" },
      signed,
    };
  }
  return { preset: "genuine", fields, signed };
}

export async function simulateScenario(
  fields: Fields,
  signed: Signed,
  live: LiveState,
): Promise<Verdict> {
  const s = live.suppliers.find((x) => x.supplier_id === fields.supplierId);
  const isRot = signed.context === ROTATION_CONTEXT;

  if (isRot) {
    const req = rotationFor(
      fields,
      signed.nonce ?? BigInt(s?.rotation_nonce ?? 0),
      signed.newPk ?? generateMlDsa44Keypair().publicKey,
    );
    const payload = new Uint8Array(
      await read<Uint8Array>("rotation_payload", [rotationRequestToScVal(req)]),
    );
    const result = await simulate(
      "propose_rotation",
      [rotationRequestToScVal(req), bytesToScVal(signed.signature)],
      ADMIN,
    );
    const localValid = s
      ? verifyWithContext(signed.signature, payload, new Uint8Array(s.pk), ROTATION_CONTEXT)
      : null;
    return {
      result,
      payload,
      context: ROTATION_CONTEXT,
      method: "propose_rotation",
      localValid,
      signedPayload: signed.payload,
      signature: signed.signature,
      approval: null,
      alreadyPaid: false,
      time: Date.now(),
    };
  }

  const inv = toInvoice(fields);
  const [payload, result, approval, alreadyPaid] = await Promise.all([
    invoicePayload(fields),
    simulate("pay", [
      Address.fromString(BOOKKEEPER).toScVal(),
      invoiceToScVal(inv),
      bytesToScVal(signed.signature),
    ]),
    checkApproval(fields.supplierId, fields.invoiceId).catch(() => null),
    checkPaid(fields.supplierId, fields.invoiceId).catch(() => false),
  ]);
  const localValid = s
    ? verifyWithContext(signed.signature, payload, new Uint8Array(s.pk), INVOICE_CONTEXT)
    : null;
  return {
    result,
    payload,
    context: INVOICE_CONTEXT,
    method: "pay",
    localValid,
    signedPayload: signed.payload,
    signature: signed.signature,
    approval,
    alreadyPaid,
    time: Date.now(),
  };
}

export function fieldsMatchSigned(fields: Fields, signed: Signed): boolean {
  return (
    fields.supplierId === signed.fields.supplierId &&
    fields.invoiceId === signed.fields.invoiceId &&
    fields.amount === signed.fields.amount &&
    fields.recipient === signed.fields.recipient &&
    fields.muxedId === signed.fields.muxedId &&
    fields.expiry === signed.fields.expiry
  );
}

export interface ErrorExplain {
  code: string;
  name: string;
  headline: string;
  explanation: string;
  raw: string;
}

export function errorDetails(
  raw = "",
  context?: { fields?: Fields; signed?: Signed; approval?: InvoiceApprovalView | null; method?: string },
): ErrorExplain {
  const m = raw.match(/Error\(Contract,\s*#(\d+)\)/);
  if (m) {
    const n = Number(m[1]);
    const name = CONTRACT_ERRORS[n] ?? `Contract #${n}`;
    const capStr = context?.approval ? money(context.approval.max_amount) + " CSUSD" : "the approved limit";
    const reqStr = context?.fields?.amount ? context.fields.amount + " CSUSD" : "the invoice amount";
    const plain: Record<number, { headline: string; explanation: string }> = {
      1: {
        headline: "Payment stopped. This account is not authorized to submit treasury payouts.",
        explanation: "Only the treasury admin or an enabled delegated bookkeeper can settle invoices.",
      },
      3: {
        headline: "Payment stopped. This supplier is not registered in the treasury.",
        explanation: "Register the supplier's ML-DSA-44 public key and payout address before settling invoices.",
      },
      4: {
        headline: "Payment stopped. This supplier is currently paused.",
        explanation: "The treasury admin paused payouts for this supplier.",
      },
      7: {
        headline: "Payment stopped. This invoice passed its payment deadline.",
        explanation: "The supplier's signed deadline is in the past. Request a freshly signed invoice.",
      },
      8: {
        headline: "Payment stopped. This invoice was already settled on-chain. No funds moved.",
        explanation: "Every (supplier_id, invoice_id) pair can only be paid once, blocking duplicate or replayed submissions.",
      },
      9: {
        headline: "Payment stopped. Payout address does not match the registered supplier address.",
        explanation: "CounterSign enforces that funds only go to the supplier's registered payout account.",
      },
      10: {
        headline: "Payment stopped. Payment reference (muxed ID) does not match the supplier record.",
        explanation: "The reconciliation muxed ID must match the supplier's registered payout account.",
      },
      15: {
        headline: "Rotation blocked. The supplier's cooling-off period has not elapsed yet.",
        explanation: "Payout and key changes cannot take effect until the cooling-off delay completes.",
      },
      16: {
        headline: "Payment stopped. No active buyer PO approval exists for this invoice. No funds moved.",
        explanation: "The supplier's signature is valid, but CounterSign requires an on-chain buyer PO approval cap before any bookkeeper can release funds.",
      },
      17: {
        headline: "Payment stopped. Your buyer PO approval for this invoice has expired. No funds moved.",
        explanation: "Ask the treasury admin to record a fresh on-chain PO approval before retrying.",
      },
      18: {
        headline: `Payment stopped. ${reqStr} exceeds your on-chain PO approval cap of ${capStr}. No funds moved.`,
        explanation: "Even with a genuine supplier ML-DSA-44 signature, CounterSign blocks any invoice that exceeds the buyer's on-chain Purchase Order cap.",
      },
    };
    const info = plain[n] ?? {
      headline: `Payment stopped (${name}). No funds moved.`,
      explanation: "The deployed Soroban contract rejected this request.",
    };
    return { code: `#${n}`, name, ...info, raw };
  }

  if (/Error\(Crypto,\s*InvalidInput\)/.test(raw)) {
    if (context?.method === "propose_rotation") {
      return {
        code: "Crypto",
        name: "Invalid ML-DSA-44 rotation signature",
        headline: "Rotation blocked. This payout change was not signed by the supplier's registered key.",
        explanation: "Protocol 30 ML-DSA-44 verification failed. Only the supplier's currently registered post-quantum key can start a payout rotation.",
        raw,
      };
    }
    const addrChanged = context?.fields && context?.signed && context.fields.recipient !== context.signed.fields.recipient;
    const amtChanged = context?.fields && context?.signed && context.fields.amount !== context.signed.fields.amount;
    const headline = addrChanged
      ? "Payment stopped. The payout address changed after your supplier signed this invoice. No funds moved."
      : amtChanged
      ? "Payment stopped. The invoice amount changed after your supplier signed it. No funds moved."
      : "Payment stopped. The supplier's post-quantum signature does not match this invoice. No funds moved.";
    return {
      code: "Crypto",
      name: "ML-DSA-44 signature rejected",
      headline,
      explanation: "Soroban Protocol 30 ML-DSA-44 verification (CAP-87) failed against the supplier's registered 1,312-byte public key.",
      raw,
    };
  }

  return {
    code: "RPC",
    name: parseContractError(raw),
    headline: "Payment stopped. The Stellar Testnet contract rejected this request. No funds moved.",
    explanation: "The Soroban RPC simulation returned an error.",
    raw,
  };
}

export async function fingerprint(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy);
  return bytesToHex(new Uint8Array(digest)).slice(0, 16);
}

export async function simulatePayment(
  fields: Fields,
  signature: Uint8Array,
  live: LiveState,
  signedPayload: Uint8Array = new Uint8Array(),
): Promise<Verdict> {
  return simulateScenario(
    fields,
    {
      signature,
      payload: signedPayload,
      fields: { ...fields },
      signer: "Browser ephemeral ML-DSA-44 key",
      context: INVOICE_CONTEXT,
    },
    live,
  );
}
