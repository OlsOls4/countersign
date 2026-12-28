import { ml_dsa44 } from "@noble/post-quantum/ml-dsa.js";
import { Account, MuxedAccount, StrKey } from "@stellar/stellar-sdk";
import {
  CSUSD_DECIMALS,
  INVOICE_CONTEXT,
  ML_DSA_44_PK_BYTES,
  ML_DSA_44_SIG_BYTES,
  ML_DSA_44_SK_BYTES,
  ROTATION_CONTEXT,
} from "./constants.js";

const textEncoder = new TextEncoder();

export interface MlDsa44Keypair {
  seed: Uint8Array;
  publicKey: Uint8Array;
  secretKey: Uint8Array;
}

/**
 * Generate a FIPS 204 ML-DSA-44 keypair using @noble/post-quantum 0.8.1.
 * Pass a 32-byte seed for deterministic generation, or omit for CSPRNG randomness.
 */
export function generateMlDsa44Keypair(seed?: Uint8Array): MlDsa44Keypair {
  const actualSeed = seed ? new Uint8Array(seed) : new Uint8Array(32);
  if (!seed) {
    crypto.getRandomValues(actualSeed);
  }
  if (actualSeed.length !== 32) {
    throw new Error(`ML-DSA-44 seed must be 32 bytes, got ${actualSeed.length}`);
  }
  const { publicKey, secretKey } = ml_dsa44.keygen(actualSeed);
  if (publicKey.length !== ML_DSA_44_PK_BYTES || secretKey.length !== ML_DSA_44_SK_BYTES) {
    throw new Error("Unexpected ML-DSA-44 key dimensions");
  }
  return { seed: actualSeed, publicKey, secretKey };
}

/**
 * Pure FIPS 204 ML-DSA-44 signing with explicit domain-separation context.
 * Matches Soroban SDK 30 env.crypto().ml_dsa_44_verify(&pk, &msg, &sig, &ctx).
 */
export function signWithContext(
  payload: Uint8Array,
  secretKey: Uint8Array,
  context: string,
): Uint8Array {
  const ctxBytes = textEncoder.encode(context);
  const sig = ml_dsa44.sign(payload, secretKey, { context: ctxBytes });
  if (sig.length !== ML_DSA_44_SIG_BYTES) {
    throw new Error(`Unexpected ML-DSA-44 signature length: ${sig.length}`);
  }
  return sig;
}

export function verifyWithContext(
  signature: Uint8Array,
  payload: Uint8Array,
  publicKey: Uint8Array,
  context: string,
): boolean {
  const ctxBytes = textEncoder.encode(context);
  return ml_dsa44.verify(signature, payload, publicKey, { context: ctxBytes });
}

export function signInvoicePayload(payload: Uint8Array, secretKey: Uint8Array): Uint8Array {
  return signWithContext(payload, secretKey, INVOICE_CONTEXT);
}

export function signRotationPayload(payload: Uint8Array, secretKey: Uint8Array): Uint8Array {
  return signWithContext(payload, secretKey, ROTATION_CONTEXT);
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (clean.length % 2 !== 0) {
    throw new Error("Hex string must have even length");
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/**
 * Encode a Stellar classic account G... plus a u64 reconciliation ID into an M... muxed account.
 */
export function encodeMuxedAccount(gAddress: string, muxedId: bigint): string {
  return new MuxedAccount(new Account(gAddress, "0"), muxedId.toString()).accountId();
}

/**
 * Encode a Stellar Soroban contract address C... plus a u64 reconciliation ID into a
 * Protocol 30 (CAP-84) W... muxed contract address.
 */
export function encodeMuxedContract(cAddress: string, muxedId: bigint): string {
  const raw = StrKey.decodeContract(cAddress);
  const buf = new Uint8Array(40);
  buf.set(raw, 0);
  const view = new DataView(buf.buffer);
  view.setBigUint64(32, muxedId, false);
  return StrKey.encodeMuxedContract(buf);
}

export function formatCsusd(stroops: bigint): string {
  const neg = stroops < 0n;
  const abs = neg ? -stroops : stroops;
  const scale = 10n ** BigInt(CSUSD_DECIMALS);
  const whole = abs / scale;
  const frac = (abs % scale).toString().padStart(CSUSD_DECIMALS, "0").replace(/0+$/, "");
  const sign = neg ? "-" : "";
  return frac ? `${sign}${whole}.${frac}` : `${sign}${whole}.00`;
}

export function parseCsusd(amountStr: string): bigint {
  const trimmed = amountStr.trim();
  const [wholePart, fracPart = ""] = trimmed.split(".");
  if (!/^\d+$/.test(wholePart) || (fracPart && !/^\d+$/.test(fracPart))) {
    throw new Error(`Invalid CSUSD amount: ${amountStr}`);
  }
  const paddedFrac = fracPart.slice(0, CSUSD_DECIMALS).padEnd(CSUSD_DECIMALS, "0");
  return BigInt(wholePart) * 10n ** BigInt(CSUSD_DECIMALS) + BigInt(paddedFrac);
}
