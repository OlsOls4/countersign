import {
  Address,
  Contract,
  Keypair,
  Transaction,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import {
  CONTRACT_ERRORS,
  RPC_TIMEOUT_MS,
  TESTNET_NETWORK_PASSPHRASE,
  TESTNET_RPC_URL,
  stellarExpertTxUrl,
} from "./constants.js";

export interface InvoiceInput {
  supplierId: string;
  invoiceId: string;
  token: string;
  amount: bigint;
  recipient: string;
  muxedId: bigint;
  expiry: bigint;
}

export interface RotationRequestInput {
  supplierId: string;
  nonce: bigint;
  newPayout: string;
  newMuxedId: bigint;
  newPk: Uint8Array;
  expiry: bigint;
}

export interface SupplierView {
  supplier_id: string;
  name: string;
  pk: Uint8Array;
  payout: string;
  muxed_id: bigint;
  rotation_delay_secs: bigint;
  rotation_nonce: bigint;
  active: boolean;
  registered_at: bigint;
}

export interface InvoiceApprovalView {
  max_amount: bigint;
  expiry: bigint;
  active: boolean;
}

export interface PendingRotationView {
  supplier_id: string;
  nonce: bigint;
  new_payout: string;
  new_muxed_id: bigint;
  new_pk: Uint8Array;
  proposed_at: bigint;
  effective_at: bigint;
}

export interface SimulationResult<T = unknown> {
  ok: boolean;
  retval?: T;
  error?: string;
  errorCode?: string;
  cpuInstructions?: number;
  diskReadBytes?: number;
  writeBytes?: number;
  minResourceFeeStroops?: number;
  raw?: rpc.Api.SimulateTransactionResponse;
}

export interface InvokeResult<T = unknown> {
  hash: string;
  status: string;
  stellarExpertUrl: string;
  cpuInstructions: number;
  diskReadBytes: number;
  writeBytes: number;
  minResourceFeeStroops: number;
  feeChargedStroops: number;
  feeChargedXlm: string;
  retval?: T;
}

/**
 * Race an async RPC call against an AbortSignal.timeout deadline so hung RPC calls
 * fail fast instead of stalling CLI scripts or UI simulations.
 */
export async function withRpcTimeout<T>(
  promise: Promise<T>,
  label: string,
  timeoutMs: number = RPC_TIMEOUT_MS,
): Promise<T> {
  const signal = AbortSignal.timeout(timeoutMs);
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(new Error(`Soroban RPC timeout after ${timeoutMs}ms (${label})`));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (val) => {
        signal.removeEventListener("abort", onAbort);
        resolve(val);
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      },
    );
  });
}

export function createTestnetServer(rpcUrl: string = TESTNET_RPC_URL): rpc.Server {
  return new rpc.Server(rpcUrl);
}

export function bytesToScVal(bytes: Uint8Array): xdr.ScVal {
  return xdr.ScVal.scvBytes(new Uint8Array(bytes));
}

export function muxedAddressToScVal(strkey: string): xdr.ScVal {
  return Address.fromString(strkey).toScVal();
}

/**
 * Build Soroban ScVal map for the Rust `Invoice` struct.
 * Fields MUST be sorted lexicographically by key name for Soroban struct XDR encoding.
 */
export function invoiceToScVal(inv: InvoiceInput): xdr.ScVal {
  return xdr.ScVal.scvMap([
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("amount"),
      val: nativeToScVal(inv.amount, { type: "i128" }),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("expiry"),
      val: nativeToScVal(inv.expiry, { type: "u64" }),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("invoice_id"),
      val: nativeToScVal(inv.invoiceId, { type: "string" }),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("muxed_id"),
      val: nativeToScVal(inv.muxedId, { type: "u64" }),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("recipient"),
      val: muxedAddressToScVal(inv.recipient),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("supplier_id"),
      val: nativeToScVal(inv.supplierId, { type: "symbol" }),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("token"),
      val: Address.fromString(inv.token).toScVal(),
    }),
  ]);
}

/**
 * Build Soroban ScVal map for the Rust `RotationRequest` struct (keys sorted lexicographically).
 */
export function rotationRequestToScVal(req: RotationRequestInput): xdr.ScVal {
  return xdr.ScVal.scvMap([
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("expiry"),
      val: nativeToScVal(req.expiry, { type: "u64" }),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("new_muxed_id"),
      val: nativeToScVal(req.newMuxedId, { type: "u64" }),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("new_payout"),
      val: muxedAddressToScVal(req.newPayout),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("new_pk"),
      val: bytesToScVal(req.newPk),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("nonce"),
      val: nativeToScVal(req.nonce, { type: "u64" }),
    }),
    new xdr.ScMapEntry({
      key: xdr.ScVal.scvSymbol("supplier_id"),
      val: nativeToScVal(req.supplierId, { type: "symbol" }),
    }),
  ]);
}

export function parseContractError(errText: string): string {
  const m = errText.match(/Error\(Contract,\s*#(\d+)\)/);
  if (m) {
    const code = Number(m[1]);
    return CONTRACT_ERRORS[code] ? `Error(Contract, #${code}: ${CONTRACT_ERRORS[code]})` : m[0];
  }
  const c = errText.match(/Error\(Crypto,\s*\w+\)/);
  if (c) return c[0];
  const a = errText.match(/Error\(Auth,\s*\w+\)/);
  if (a) return a[0];
  return errText.slice(0, 200);
}

function extractSimResources(sim: rpc.Api.SimulateTransactionSuccessResponse): {
  cpuInstructions: number;
  diskReadBytes: number;
  writeBytes: number;
  minResourceFeeStroops: number;
} {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const built: any = sim.transactionData.build();
  const res = built?.resources ?? {};
  return {
    cpuInstructions: Number(res.instructions ?? 0),
    diskReadBytes: Number(res.diskReadBytes ?? 0),
    writeBytes: Number(res.writeBytes ?? 0),
    minResourceFeeStroops: Number(sim.minResourceFee ?? 0),
  };
}

export async function buildContractTx(
  server: rpc.Server,
  contractId: string,
  sourcePublicKey: string,
  method: string,
  args: xdr.ScVal[],
  networkPassphrase: string = TESTNET_NETWORK_PASSPHRASE,
): Promise<Transaction> {
  const account = await withRpcTimeout(server.getAccount(sourcePublicKey), `getAccount(${method})`);
  const contract = new Contract(contractId);
  return new TransactionBuilder(account, {
    fee: "100000",
    networkPassphrase,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(60)
    .build();
}

export async function simulateContractCall<T = unknown>(
  server: rpc.Server,
  contractId: string,
  sourcePublicKey: string,
  method: string,
  args: xdr.ScVal[],
  networkPassphrase: string = TESTNET_NETWORK_PASSPHRASE,
): Promise<SimulationResult<T>> {
  const tx = await buildContractTx(server, contractId, sourcePublicKey, method, args, networkPassphrase);
  const sim = await withRpcTimeout(server.simulateTransaction(tx), `simulate(${method})`);
  if (!rpc.Api.isSimulationSuccess(sim)) {
    const errStr = "error" in sim ? String(sim.error) : "Simulation failed";
    return {
      ok: false,
      error: errStr,
      errorCode: parseContractError(errStr),
      raw: sim,
    };
  }
  const metrics = extractSimResources(sim);
  const retval = sim.result?.retval ? (scValToNative(sim.result.retval) as T) : undefined;
  return {
    ok: true,
    retval,
    ...metrics,
    raw: sim,
  };
}

export async function invokeContractCall<T = unknown>(
  server: rpc.Server,
  contractId: string,
  signer: Keypair,
  method: string,
  args: xdr.ScVal[],
  networkPassphrase: string = TESTNET_NETWORK_PASSPHRASE,
): Promise<InvokeResult<T>> {
  const tx = await buildContractTx(server, contractId, signer.publicKey(), method, args, networkPassphrase);
  const sim = await withRpcTimeout(server.simulateTransaction(tx), `simulate(${method})`);
  if (!rpc.Api.isSimulationSuccess(sim)) {
    const errStr = "error" in sim ? String(sim.error) : "Simulation failed";
    throw new Error(`Simulation failed for ${method}: ${parseContractError(errStr)} (${errStr})`);
  }
  const metrics = extractSimResources(sim);
  const assembled = rpc.assembleTransaction(tx, sim).build();
  assembled.sign(signer);

  const send = await withRpcTimeout(server.sendTransaction(assembled), `send(${method})`);
  if (send.status === "ERROR") {
    throw new Error(`sendTransaction ERROR for ${method}: ${JSON.stringify(send.errorResult)}`);
  }

  let getRes: rpc.Api.GetTransactionResponse | undefined;
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    getRes = await withRpcTimeout(server.getTransaction(send.hash), `getTransaction(${method})`);
    if (getRes.status !== "NOT_FOUND") break;
  }
  if (!getRes || getRes.status !== "SUCCESS") {
    throw new Error(`Transaction ${send.hash} failed with status ${getRes?.status ?? "TIMEOUT"}`);
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rx: any = getRes.resultXdr;
  const feeChargedStroops = Number(rx?.feeCharged ?? metrics.minResourceFeeStroops + 100);
  const retval = getRes.returnValue ? (scValToNative(getRes.returnValue) as T) : undefined;

  return {
    hash: send.hash,
    status: getRes.status,
    stellarExpertUrl: stellarExpertTxUrl(send.hash),
    ...metrics,
    feeChargedStroops,
    feeChargedXlm: (feeChargedStroops / 1e7).toFixed(7),
    retval,
  };
}

// --- High-level CounterSign read helpers ---

export async function fetchSigningPayload(
  server: rpc.Server,
  contractId: string,
  sourcePublicKey: string,
  invoice: InvoiceInput,
): Promise<Uint8Array> {
  const sim = await simulateContractCall<Uint8Array>(
    server,
    contractId,
    sourcePublicKey,
    "signing_payload",
    [invoiceToScVal(invoice)],
  );
  if (!sim.ok || !sim.retval) {
    throw new Error(`fetchSigningPayload failed: ${sim.error ?? "no retval"}`);
  }
  return new Uint8Array(sim.retval);
}

export async function fetchRotationPayload(
  server: rpc.Server,
  contractId: string,
  sourcePublicKey: string,
  req: RotationRequestInput,
): Promise<Uint8Array> {
  const sim = await simulateContractCall<Uint8Array>(
    server,
    contractId,
    sourcePublicKey,
    "rotation_payload",
    [rotationRequestToScVal(req)],
  );
  if (!sim.ok || !sim.retval) {
    throw new Error(`fetchRotationPayload failed: ${sim.error ?? "no retval"}`);
  }
  return new Uint8Array(sim.retval);
}

export async function listSuppliers(
  server: rpc.Server,
  contractId: string,
  sourcePublicKey: string,
): Promise<SupplierView[]> {
  const sim = await simulateContractCall<SupplierView[]>(
    server,
    contractId,
    sourcePublicKey,
    "list_suppliers",
    [],
  );
  if (!sim.ok) throw new Error(`listSuppliers failed: ${sim.error}`);
  return sim.retval ?? [];
}

export async function getSupplier(
  server: rpc.Server,
  contractId: string,
  sourcePublicKey: string,
  supplierId: string,
): Promise<SupplierView | null> {
  const sim = await simulateContractCall<SupplierView | null>(
    server,
    contractId,
    sourcePublicKey,
    "get_supplier",
    [nativeToScVal(supplierId, { type: "symbol" })],
  );
  if (!sim.ok) throw new Error(`getSupplier failed: ${sim.error}`);
  return sim.retval ?? null;
}

export async function getApproval(
  server: rpc.Server,
  contractId: string,
  sourcePublicKey: string,
  supplierId: string,
  invoiceId: string,
): Promise<InvoiceApprovalView | null> {
  const sim = await simulateContractCall<InvoiceApprovalView | null>(
    server,
    contractId,
    sourcePublicKey,
    "get_approval",
    [
      nativeToScVal(supplierId, { type: "symbol" }),
      nativeToScVal(invoiceId, { type: "string" }),
    ],
  );
  if (!sim.ok) throw new Error(`getApproval failed: ${sim.error}`);
  return sim.retval ?? null;
}

export async function getPendingRotation(
  server: rpc.Server,
  contractId: string,
  sourcePublicKey: string,
  supplierId: string,
): Promise<PendingRotationView | null> {
  const sim = await simulateContractCall<PendingRotationView | null>(
    server,
    contractId,
    sourcePublicKey,
    "get_pending_rotation",
    [nativeToScVal(supplierId, { type: "symbol" })],
  );
  if (!sim.ok) throw new Error(`getPendingRotation failed: ${sim.error}`);
  return sim.retval ?? null;
}

export async function isInvoicePaid(
  server: rpc.Server,
  contractId: string,
  sourcePublicKey: string,
  supplierId: string,
  invoiceId: string,
): Promise<boolean> {
  const sim = await simulateContractCall<boolean>(
    server,
    contractId,
    sourcePublicKey,
    "is_invoice_paid",
    [
      nativeToScVal(supplierId, { type: "symbol" }),
      nativeToScVal(invoiceId, { type: "string" }),
    ],
  );
  if (!sim.ok) throw new Error(`isInvoicePaid failed: ${sim.error}`);
  return Boolean(sim.retval);
}

export async function getTreasuryBalance(
  server: rpc.Server,
  contractId: string,
  sourcePublicKey: string,
): Promise<bigint> {
  const sim = await simulateContractCall<bigint>(
    server,
    contractId,
    sourcePublicKey,
    "treasury_balance",
    [],
  );
  if (!sim.ok) throw new Error(`getTreasuryBalance failed: ${sim.error}`);
  return BigInt(sim.retval ?? 0n);
}
