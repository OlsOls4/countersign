import { Networks } from "@stellar/stellar-sdk";

export const TESTNET_RPC_URL = "https://soroban-testnet.stellar.org";
export const TESTNET_HORIZON_URL = "https://horizon-testnet.stellar.org";
export const TESTNET_FRIENDBOT_URL = "https://friendbot.stellar.org";
export const TESTNET_NETWORK_PASSPHRASE = Networks.TESTNET;
export const STELLAR_EXPERT_TESTNET = "https://stellar.expert/explorer/testnet";

export const RPC_TIMEOUT_MS = 15_000;

export const PAYLOAD_VERSION = 1;
export const INVOICE_CONTEXT = "countersign/invoice/v1";
export const ROTATION_CONTEXT = "countersign/rotation/v1";

export const ML_DSA_44_PK_BYTES = 1312;
export const ML_DSA_44_SK_BYTES = 2560;
export const ML_DSA_44_SIG_BYTES = 2420;

export const CSUSD_ASSET_CODE = "CSUSD";
export const CSUSD_DECIMALS = 7;

export const CONTRACT_ERRORS: Record<number, string> = {
  1: "Unauthorized",
  2: "SupplierAlreadyExists",
  3: "SupplierNotFound",
  4: "SupplierInactive",
  5: "InvalidAmount",
  6: "TokenMismatch",
  7: "InvoiceExpired",
  8: "InvoiceAlreadyPaid",
  9: "RecipientMismatch",
  10: "MuxedIdMismatch",
  11: "RotationExpired",
  12: "InvalidRotationNonce",
  13: "RotationAlreadyPending",
  14: "NoPendingRotation",
  15: "CooldownActive",
  16: "ApprovalRequired",
  17: "ApprovalExpired",
  18: "ExceedsApprovedCap",
};

export function stellarExpertTxUrl(hash: string): string {
  return `${STELLAR_EXPERT_TESTNET}/tx/${hash}`;
}

export function stellarExpertContractUrl(contractId: string): string {
  return `${STELLAR_EXPERT_TESTNET}/contract/${contractId}`;
}
