import fs from "node:fs";
import path from "node:path";
import {
  Address,
  Keypair,
  nativeToScVal,
  rpc,
} from "@stellar/stellar-sdk";
import {
  INVOICE_CONTEXT,
  ROTATION_CONTEXT,
  TESTNET_NETWORK_PASSPHRASE,
  buildContractTx,
  bytesToScVal,
  createTestnetServer,
  encodeMuxedAccount,
  encodeMuxedContract,
  fetchRotationPayload,
  fetchSigningPayload,
  formatCsusd,
  generateMlDsa44Keypair,
  getApproval,
  getPendingRotation,
  getSupplier,
  getTreasuryBalance,
  invokeContractCall,
  invoiceToScVal,
  isInvoicePaid,
  muxedAddressToScVal,
  parseCsusd,
  rotationRequestToScVal,
  signInvoicePayload,
  signRotationPayload,
  simulateContractCall,
  stellarExpertTxUrl,
} from "@countersign/core";

const ROOT = path.resolve(import.meta.dirname, "..");
const ENV_PATH = path.join(ROOT, ".env.local");
const DEPLOYMENT_PATH = path.join(ROOT, "deployment.json");
const EVIDENCE_PATH = path.join(ROOT, "evidence.json");

const SEVEN_DAYS_SECS = 604_800n;
const THIRTY_DAYS_SECS = 30n * 86_400n;

function sanitizeSecrets(text) {
  return String(text ?? "")
    .replace(/--source-account\s+\S+/g, "--source-account [REDACTED]")
    .replace(/S[A-Z2-7]{55}/g, "S[REDACTED]");
}

function loadEnv(filePath) {
  const map = {};
  for (const line of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq > 0) map[trimmed.slice(0, eq)] = trimmed.slice(eq + 1);
  }
  return map;
}

/**
 * Verify an attack is refused by live Soroban RPC simulation, and also submit an
 * on-chain transaction using a reference Soroban footprint so Stellar Expert records
 * a verifiable FAILED transaction hash proving the Soroban host rejected the attack.
 */
async function proveRefusal(server, contractId, signer, method, args, referenceSim) {
  const sim = await simulateContractCall(server, contractId, signer.publicKey(), method, args);
  if (sim.ok) {
    throw new Error(`SECURITY FAILURE: expected ${method} attack to fail, but simulation succeeded!`);
  }

  let onChainFailedTx = null;
  if (referenceSim && rpc.Api.isSimulationSuccess(referenceSim)) {
    try {
      const tx = await buildContractTx(
        server,
        contractId,
        signer.publicKey(),
        method,
        args,
        TESTNET_NETWORK_PASSPHRASE
      );
      const assembled = rpc.assembleTransaction(tx, referenceSim).build();
      assembled.sign(signer);
      const send = await server.sendTransaction(assembled);
      if (send.status === "PENDING") {
        let getRes;
        for (let i = 0; i < 30; i++) {
          await new Promise((r) => setTimeout(r, 1000));
          getRes = await server.getTransaction(send.hash);
          if (getRes.status !== "NOT_FOUND") break;
        }
        if (getRes && getRes.status === "FAILED") {
          onChainFailedTx = {
            hash: send.hash,
            status: getRes.status,
            url: stellarExpertTxUrl(send.hash),
          };
        }
      }
    } catch {
      // Fallback: live RPC simulation refusal is still recorded
    }
  }

  return {
    rejected: true,
    errorCode: sim.errorCode,
    rpcError: sanitizeSecrets(sim.error ?? "").slice(0, 260),
    onChainFailedTx,
  };
}

async function main() {
  const env = loadEnv(ENV_PATH);
  const deployment = JSON.parse(fs.readFileSync(DEPLOYMENT_PATH, "utf8"));
  const contractId = deployment.countersignContractId;
  const vaultContractId = deployment.supplierVaultContractId;
  const tokenId = deployment.csusdTokenContractId;

  const adminKp = Keypair.fromSecret(env.ADMIN_SECRET);
  const bookkeeperKp = Keypair.fromSecret(env.BOOKKEEPER_SECRET);
  const supplier1Kp = Keypair.fromSecret(env.SUPPLIER1_SECRET);
  const supplier2Kp = Keypair.fromSecret(env.SUPPLIER2_SECRET);
  const attackerKp = Keypair.random();

  const server = createTestnetServer(deployment.rpcUrl);
  const runTag = Date.now().toString().slice(-5);
  const nowSec = BigInt(Math.floor(Date.now() / 1000));

  // Deterministic demo ML-DSA-44 keys for reproducible judge demos (public test keys)
  const pk1Kp = generateMlDsa44Keypair(new Uint8Array(32).fill(0x31));
  const pk2Kp = generateMlDsa44Keypair(new Uint8Array(32).fill(0x32));
  const pk3Kp = generateMlDsa44Keypair(new Uint8Array(32).fill(0x33));

  const m1 = encodeMuxedAccount(supplier1Kp.publicKey(), 1001n);
  const m2 = encodeMuxedAccount(supplier2Kp.publicKey(), 2002n);
  const wVault = encodeMuxedContract(vaultContractId, 4004n);

  const evidence = {
    project: "CounterSign",
    version: "v2",
    network: "Stellar Testnet (Protocol 30)",
    generatedAt: new Date().toISOString(),
    contracts: {
      countersign: {
        id: contractId,
        url: deployment.countersignContractUrl,
      },
      supplierVault: {
        id: vaultContractId,
        url: deployment.supplierVaultContractUrl,
        muxedWAddress: wVault,
        muxedId: "4004",
      },
      csusdToken: {
        id: tokenId,
        url: deployment.csusdTokenContractUrl,
        assetCode: deployment.csusdAssetCode,
        note: deployment.csusdAssetNote,
      },
    },
    setupTransactions: deployment.setupTransactions,
    demoRun: {},
    metrics: {},
  };

  console.log("=== CounterSign v2 Live Testnet Evidence Suite ===");
  console.log("CounterSign v2 contract:", contractId);
  console.log("Supplier Vault contract:", vaultContractId);
  console.log("Supplier W... muxed address:", wVault);
  console.log("CSUSD SAC token:", tokenId);

  // 1a. Register acme_uk with 7-day (604,800s) cooling-off period to protect live demo
  const existingAcme = await getSupplier(server, contractId, adminKp.publicKey(), "acme_uk");
  if (!existingAcme) {
    const regAcme = await invokeContractCall(server, contractId, adminKp, "register_supplier", [
      nativeToScVal("acme_uk", { type: "symbol" }),
      nativeToScVal("Acme Components UK Ltd", { type: "string" }),
      bytesToScVal(pk1Kp.publicKey),
      muxedAddressToScVal(m1),
      nativeToScVal(1001n, { type: "u64" }),
      nativeToScVal(SEVEN_DAYS_SECS, { type: "u64" }),
    ]);
    console.log(`[1a] Registered acme_uk (M... muxed_id=1001, cooldown=7d): ${regAcme.hash}`);
    evidence.demoRun.registerSupplier = {
      supplierId: "acme_uk",
      payoutMuxed: m1,
      muxedId: "1001",
      cooldownSecs: Number(SEVEN_DAYS_SECS),
      hash: regAcme.hash,
      url: regAcme.stellarExpertUrl,
    };
  }

  // 1b. Register north_fab with Protocol 30 W... muxed contract address and 7-day cooldown
  const existingNorth = await getSupplier(server, contractId, adminKp.publicKey(), "north_fab");
  if (!existingNorth) {
    const regNorth = await invokeContractCall(server, contractId, adminKp, "register_supplier", [
      nativeToScVal("north_fab", { type: "symbol" }),
      nativeToScVal("Northern Fabrication Ltd (Soroban Vault)", { type: "string" }),
      bytesToScVal(pk3Kp.publicKey),
      muxedAddressToScVal(wVault),
      nativeToScVal(4004n, { type: "u64" }),
      nativeToScVal(SEVEN_DAYS_SECS, { type: "u64" }),
    ]);
    console.log(`[1b] Registered north_fab (W... muxed_id=4004, cooldown=7d): ${regNorth.hash}`);
    evidence.demoRun.registerShowcaseSupplier = {
      supplierId: "north_fab",
      payoutMuxed: wVault,
      muxedId: "4004",
      cooldownSecs: Number(SEVEN_DAYS_SECS),
      hash: regNorth.hash,
      url: regNorth.stellarExpertUrl,
    };
  }

  // 1c. Register dedicated rot_demo supplier with 15-second cooldown for rotation lifecycle proof
  const rotSupId = (await getSupplier(server, contractId, adminKp.publicKey(), "rot_demo"))
    ? `rot_${runTag}`
    : "rot_demo";
  const regRot = await invokeContractCall(server, contractId, adminKp, "register_supplier", [
    nativeToScVal(rotSupId, { type: "symbol" }),
    nativeToScVal("Rotation Demo Supplier Ltd", { type: "string" }),
    bytesToScVal(pk1Kp.publicKey),
    muxedAddressToScVal(m1),
    nativeToScVal(1001n, { type: "u64" }),
    nativeToScVal(15n, { type: "u64" }),
  ]);
  console.log(`[1c] Registered ${rotSupId} (cooldown=15s): ${regRot.hash}`);
  evidence.demoRun.registerRotationSupplier = {
    supplierId: rotSupId,
    payoutMuxed: m1,
    muxedId: "1001",
    cooldownSecs: 15,
    hash: regRot.hash,
    url: regRot.stellarExpertUrl,
  };

  // 2. Buyer admin approves PO cap for acme_uk invoice, then bookkeeper settles two-sided ML-DSA-44 pay (M...)
  const inv1 = {
    supplierId: "acme_uk",
    invoiceId: `INV-2026-${runTag}-01`,
    token: tokenId,
    amount: parseCsusd("2500.00"),
    recipient: m1,
    muxedId: 1001n,
    expiry: nowSec + 3600n,
  };
  const app1 = await invokeContractCall(server, contractId, adminKp, "approve_invoice", [
    nativeToScVal(inv1.supplierId, { type: "symbol" }),
    nativeToScVal(inv1.invoiceId, { type: "string" }),
    nativeToScVal(parseCsusd("2500.00"), { type: "i128" }),
    nativeToScVal(nowSec + 3600n, { type: "u64" }),
  ]);
  console.log(`[2a] Buyer PO approval recorded (${inv1.invoiceId}, cap=2500 CSUSD): ${app1.hash}`);
  evidence.demoRun.buyerApproveInvoice = {
    supplierId: inv1.supplierId,
    invoiceId: inv1.invoiceId,
    maxAmountCsusd: "2500.00",
    hash: app1.hash,
    url: app1.stellarExpertUrl,
  };

  const payload1 = await fetchSigningPayload(server, contractId, bookkeeperKp.publicKey(), inv1);
  const sig1 = signInvoicePayload(payload1, pk1Kp.secretKey);
  const validPayArgs = [
    Address.fromString(bookkeeperKp.publicKey()).toScVal(),
    invoiceToScVal(inv1),
    bytesToScVal(sig1),
  ];
  const validPaySim = await simulateContractCall(
    server,
    contractId,
    bookkeeperKp.publicKey(),
    "pay",
    validPayArgs
  );
  if (!validPaySim.ok) throw new Error("Valid pay simulation failed: " + validPaySim.error);

  const pay1 = await invokeContractCall(server, contractId, bookkeeperKp, "pay", validPayArgs);
  const paidFlag = await isInvoicePaid(server, contractId, bookkeeperKp.publicKey(), "acme_uk", inv1.invoiceId);
  const balAfterPay1 = await getTreasuryBalance(server, contractId, bookkeeperKp.publicKey());

  console.log(`[2b] Valid two-sided ML-DSA-44 pay (M...) by bookkeeper: ${pay1.hash} (CPU=${pay1.cpuInstructions}, fee=${pay1.feeChargedXlm} XLM, paid=${paidFlag})`);
  evidence.demoRun.validInvoicePayment = {
    callerRole: "bookkeeper",
    supplierId: "acme_uk",
    invoiceId: inv1.invoiceId,
    amountCsusd: "2500.00",
    approvedCapCsusd: "2500.00",
    recipientMuxed: m1,
    muxedId: "1001",
    isInvoicePaid: paidFlag,
    treasuryBalanceAfterCsusd: formatCsusd(balAfterPay1),
    hash: pay1.hash,
    url: pay1.stellarExpertUrl,
    cpuInstructions: pay1.cpuInstructions,
    minResourceFeeStroops: pay1.minResourceFeeStroops,
    feeChargedStroops: pay1.feeChargedStroops,
    feeChargedXlm: pay1.feeChargedXlm,
  };
  evidence.metrics.mlDsa44Pay = {
    cpuInstructions: pay1.cpuInstructions,
    cpuBudgetPercent: Number(((pay1.cpuInstructions / 100_000_000) * 100).toFixed(2)),
    minResourceFeeStroops: pay1.minResourceFeeStroops,
    feeChargedStroops: pay1.feeChargedStroops,
    feeChargedXlm: pay1.feeChargedXlm,
    signatureBytes: sig1.length,
    publicKeyBytes: pk1Kp.publicKey.length,
    context: INVOICE_CONTEXT,
  };

  // 2c. Live Protocol 30 W... muxed contract payout to north_fab's Soroban Vault!
  const invW = {
    supplierId: "north_fab",
    invoiceId: `INV-W-2026-${runTag}`,
    token: tokenId,
    amount: parseCsusd("1750.00"),
    recipient: wVault,
    muxedId: 4004n,
    expiry: nowSec + 3600n,
  };
  const appW = await invokeContractCall(server, contractId, adminKp, "approve_invoice", [
    nativeToScVal(invW.supplierId, { type: "symbol" }),
    nativeToScVal(invW.invoiceId, { type: "string" }),
    nativeToScVal(parseCsusd("2000.00"), { type: "i128" }),
    nativeToScVal(nowSec + 3600n, { type: "u64" }),
  ]);
  const payloadW = await fetchSigningPayload(server, contractId, bookkeeperKp.publicKey(), invW);
  const sigW = signInvoicePayload(payloadW, pk3Kp.secretKey);
  const payW = await invokeContractCall(server, contractId, bookkeeperKp, "pay", [
    Address.fromString(bookkeeperKp.publicKey()).toScVal(),
    invoiceToScVal(invW),
    bytesToScVal(sigW),
  ]);
  const vaultBal = await getTreasuryBalance(server, vaultContractId, bookkeeperKp.publicKey());
  console.log(`[2c] Valid Protocol 30 W... muxed contract pay: ${payW.hash} (vault balance=${formatCsusd(vaultBal)} CSUSD, CPU=${payW.cpuInstructions})`);
  evidence.demoRun.validMuxedContractPayment = {
    callerRole: "bookkeeper",
    supplierId: "north_fab",
    invoiceId: invW.invoiceId,
    amountCsusd: "1750.00",
    approvedCapCsusd: "2000.00",
    recipientMuxedW: wVault,
    vaultContractId,
    muxedId: "4004",
    vaultBalanceAfterCsusd: formatCsusd(vaultBal),
    approveHash: appW.hash,
    approveUrl: appW.stellarExpertUrl,
    hash: payW.hash,
    url: payW.stellarExpertUrl,
    cpuInstructions: payW.cpuInstructions,
    feeChargedStroops: payW.feeChargedStroops,
    feeChargedXlm: payW.feeChargedXlm,
  };

  // 3. Attack 1: ExceedsApprovedCap (valid supplier ML-DSA-44 signature, but exceeds buyer's on-chain PO cap!)
  const invOverCap = {
    supplierId: "acme_uk",
    invoiceId: `INV-2026-${runTag}-CAP`,
    token: tokenId,
    amount: parseCsusd("3500.00"),
    recipient: m1,
    muxedId: 1001n,
    expiry: nowSec + 3600n,
  };
  await invokeContractCall(server, contractId, adminKp, "approve_invoice", [
    nativeToScVal(invOverCap.supplierId, { type: "symbol" }),
    nativeToScVal(invOverCap.invoiceId, { type: "string" }),
    nativeToScVal(parseCsusd("2000.00"), { type: "i128" }),
    nativeToScVal(nowSec + 3600n, { type: "u64" }),
  ]);
  // Capture a reference valid sim on this approval key by simulating a valid 1,500 invoice first
  const refCapInv = { ...invOverCap, amount: parseCsusd("1500.00") };
  const refCapPayload = await fetchSigningPayload(server, contractId, bookkeeperKp.publicKey(), refCapInv);
  const refCapSig = signInvoicePayload(refCapPayload, pk1Kp.secretKey);
  const refCapSim = await simulateContractCall(server, contractId, bookkeeperKp.publicKey(), "pay", [
    Address.fromString(bookkeeperKp.publicKey()).toScVal(),
    invoiceToScVal(refCapInv),
    bytesToScVal(refCapSig),
  ]);

  const overCapPayload = await fetchSigningPayload(server, contractId, bookkeeperKp.publicKey(), invOverCap);
  const overCapSig = signInvoicePayload(overCapPayload, pk1Kp.secretKey);
  const attackOverCap = await proveRefusal(
    server,
    contractId,
    bookkeeperKp,
    "pay",
    [
      Address.fromString(bookkeeperKp.publicKey()).toScVal(),
      invoiceToScVal(invOverCap),
      bytesToScVal(overCapSig),
    ],
    refCapSim.raw
  );
  console.log(`[3] Attack (ExceedsApprovedCap: 3500 > 2000 cap) REFUSED: ${attackOverCap.errorCode} onChainTx=${attackOverCap.onChainFailedTx?.hash ?? "sim-only"}`);
  evidence.demoRun.exceedsApprovedCapRefusal = {
    ...attackOverCap,
    invoiceId: invOverCap.invoiceId,
    signedAmountCsusd: "3500.00",
    buyerCapCsusd: "2000.00",
  };

  // 4. Attack 2: ApprovalRequired (valid supplier ML-DSA-44 signature, NO buyer PO approval!)
  const invNoApproval = {
    supplierId: "acme_uk",
    invoiceId: `INV-2026-${runTag}-NOAPP`,
    token: tokenId,
    amount: parseCsusd("1200.00"),
    recipient: m1,
    muxedId: 1001n,
    expiry: nowSec + 3600n,
  };
  const noAppPayload = await fetchSigningPayload(server, contractId, bookkeeperKp.publicKey(), invNoApproval);
  const noAppSig = signInvoicePayload(noAppPayload, pk1Kp.secretKey);
  const attackNoApproval = await proveRefusal(
    server,
    contractId,
    bookkeeperKp,
    "pay",
    [
      Address.fromString(bookkeeperKp.publicKey()).toScVal(),
      invoiceToScVal(invNoApproval),
      bytesToScVal(noAppSig),
    ],
    validPaySim.raw
  );
  console.log(`[4] Attack (ApprovalRequired: valid supplier sig, no buyer approval) REFUSED: ${attackNoApproval.errorCode} onChainTx=${attackNoApproval.onChainFailedTx?.hash ?? "sim-only"}`);
  evidence.demoRun.approvalRequiredRefusal = {
    ...attackNoApproval,
    invoiceId: invNoApproval.invoiceId,
  };

  // 5. Attack 3: Tampered payout address (BEC redirected supplier payment)
  const invTamperedRecipient = {
    ...inv1,
    invoiceId: `INV-2026-${runTag}-ATK1`,
    recipient: attackerKp.publicKey(),
  };
  const attack1 = await proveRefusal(
    server,
    contractId,
    bookkeeperKp,
    "pay",
    [
      Address.fromString(bookkeeperKp.publicKey()).toScVal(),
      invoiceToScVal(invTamperedRecipient),
      bytesToScVal(sig1),
    ],
    validPaySim.raw
  );
  console.log(`[5] Attack (tampered recipient) REFUSED: ${attack1.errorCode} onChainTx=${attack1.onChainFailedTx?.hash ?? "sim-only"}`);
  evidence.demoRun.tamperedRecipientRefusal = attack1;

  // 6. Attack 4: Tampered invoice amount (2,500 -> 25,000 CSUSD)
  const invTamperedAmount = {
    ...inv1,
    invoiceId: `INV-2026-${runTag}-ATK2`,
    amount: parseCsusd("25000.00"),
  };
  const attack2 = await proveRefusal(
    server,
    contractId,
    bookkeeperKp,
    "pay",
    [
      Address.fromString(bookkeeperKp.publicKey()).toScVal(),
      invoiceToScVal(invTamperedAmount),
      bytesToScVal(sig1),
    ],
    validPaySim.raw
  );
  console.log(`[6] Attack (tampered amount) REFUSED: ${attack2.errorCode} onChainTx=${attack2.onChainFailedTx?.hash ?? "sim-only"}`);
  evidence.demoRun.tamperedAmountRefusal = attack2;

  // 7. Attack 5: Replayed invoice (re-submitting already-paid INV-2026-...-01)
  const attack3 = await proveRefusal(
    server,
    contractId,
    bookkeeperKp,
    "pay",
    validPayArgs,
    validPaySim.raw
  );
  console.log(`[7] Attack (replayed invoice) REFUSED: ${attack3.errorCode} onChainTx=${attack3.onChainFailedTx?.hash ?? "sim-only"}`);
  evidence.demoRun.replayedInvoiceRefusal = attack3;

  // 8. Attack 6: Forged / unsigned payout rotation (wrong ML-DSA-44 key) on rot_demo
  const rot0 = {
    supplierId: rotSupId,
    nonce: 0n,
    newPayout: m2,
    newMuxedId: 2002n,
    newPk: pk2Kp.publicKey,
    expiry: nowSec + 3600n,
  };
  const rot0Payload = await fetchRotationPayload(server, contractId, adminKp.publicKey(), rot0);
  const forgedRotSig = signRotationPayload(rot0Payload, pk2Kp.secretKey);
  const validRot0Sig = signRotationPayload(rot0Payload, pk1Kp.secretKey);
  const validRotSim = await simulateContractCall(
    server,
    contractId,
    adminKp.publicKey(),
    "propose_rotation",
    [rotationRequestToScVal(rot0), bytesToScVal(validRot0Sig)]
  );
  const attack4 = await proveRefusal(
    server,
    contractId,
    adminKp,
    "propose_rotation",
    [rotationRequestToScVal(rot0), bytesToScVal(forgedRotSig)],
    validRotSim.raw
  );
  console.log(`[8] Attack (forged rotation) REFUSED: ${attack4.errorCode} onChainTx=${attack4.onChainFailedTx?.hash ?? "sim-only"}`);
  evidence.demoRun.forgedRotationRefusal = attack4;

  // 9. Full rotation lifecycle on dedicated rot_demo (15s cooldown)
  const prop0 = await invokeContractCall(server, contractId, adminKp, "propose_rotation", [
    rotationRequestToScVal(rot0),
    bytesToScVal(validRot0Sig),
  ]);
  const pending0 = await getPendingRotation(server, contractId, adminKp.publicKey(), rotSupId);
  console.log(`[9a] Rotation proposed on ${rotSupId} (nonce 0): ${prop0.hash} effective_at=${pending0?.effective_at}`);

  const earlyFinalize = await simulateContractCall(
    server,
    contractId,
    adminKp.publicKey(),
    "finalize_rotation",
    [nativeToScVal(rotSupId, { type: "symbol" })]
  );
  console.log(`[9b] Early finalize blocked: ${earlyFinalize.errorCode}`);

  const cancel0 = await invokeContractCall(server, contractId, adminKp, "cancel_rotation", [
    nativeToScVal(rotSupId, { type: "symbol" }),
  ]);
  console.log(`[9c] Rotation cancelled by buyer admin: ${cancel0.hash}`);

  const rot1 = { ...rot0, nonce: 1n };
  const rot1Payload = await fetchRotationPayload(server, contractId, adminKp.publicKey(), rot1);
  const validRot1Sig = signRotationPayload(rot1Payload, pk1Kp.secretKey);
  const prop1 = await invokeContractCall(server, contractId, adminKp, "propose_rotation", [
    rotationRequestToScVal(rot1),
    bytesToScVal(validRot1Sig),
  ]);
  console.log(`[9d] Rotation re-proposed (nonce 1): ${prop1.hash}. Waiting 18s for testnet cooldown...`);
  await new Promise((r) => setTimeout(r, 18000));

  const fin1 = await invokeContractCall(server, contractId, adminKp, "finalize_rotation", [
    nativeToScVal(rotSupId, { type: "symbol" }),
  ]);
  console.log(`[9e] Rotation finalized on-chain: ${fin1.hash}`);

  const invPostRot = {
    supplierId: rotSupId,
    invoiceId: `INV-2026-${runTag}-02`,
    token: tokenId,
    amount: parseCsusd("900.00"),
    recipient: m2,
    muxedId: 2002n,
    expiry: BigInt(Math.floor(Date.now() / 1000)) + 3600n,
  };
  await invokeContractCall(server, contractId, adminKp, "approve_invoice", [
    nativeToScVal(invPostRot.supplierId, { type: "symbol" }),
    nativeToScVal(invPostRot.invoiceId, { type: "string" }),
    nativeToScVal(parseCsusd("1000.00"), { type: "i128" }),
    nativeToScVal(BigInt(Math.floor(Date.now() / 1000)) + 3600n, { type: "u64" }),
  ]);
  const payload2 = await fetchSigningPayload(server, contractId, bookkeeperKp.publicKey(), invPostRot);
  const sig2NewKey = signInvoicePayload(payload2, pk2Kp.secretKey);
  const pay2 = await invokeContractCall(server, contractId, bookkeeperKp, "pay", [
    Address.fromString(bookkeeperKp.publicKey()).toScVal(),
    invoiceToScVal(invPostRot),
    bytesToScVal(sig2NewKey),
  ]);
  console.log(`[9f] Post-rotation invoice paid with NEW key PK2: ${pay2.hash}`);

  const invOldKey = { ...invPostRot, invoiceId: `INV-2026-${runTag}-03` };
  const payload3 = await fetchSigningPayload(server, contractId, bookkeeperKp.publicKey(), invOldKey);
  const sig3OldKey = signInvoicePayload(payload3, pk1Kp.secretKey);
  const oldKeySim = await simulateContractCall(server, contractId, bookkeeperKp.publicKey(), "pay", [
    Address.fromString(bookkeeperKp.publicKey()).toScVal(),
    invoiceToScVal(invOldKey),
    bytesToScVal(sig3OldKey),
  ]);
  console.log(`[9g] Old key PK1 rejected after rotation: ${oldKeySim.errorCode}`);

  evidence.demoRun.rotationLifecycle = {
    supplierId: rotSupId,
    context: ROTATION_CONTEXT,
    proposeNonce0: { hash: prop0.hash, url: prop0.stellarExpertUrl },
    earlyFinalizeBlocked: { rejected: !earlyFinalize.ok, errorCode: earlyFinalize.errorCode },
    adminCancel: { hash: cancel0.hash, url: cancel0.stellarExpertUrl },
    proposeNonce1: { hash: prop1.hash, url: prop1.stellarExpertUrl },
    finalizeAfterCooldown: { hash: fin1.hash, url: fin1.stellarExpertUrl },
    postRotationPayWithNewKey: {
      invoiceId: invPostRot.invoiceId,
      amountCsusd: "900.00",
      newRecipientMuxed: m2,
      newMuxedId: "2002",
      hash: pay2.hash,
      url: pay2.stellarExpertUrl,
      cpuInstructions: pay2.cpuInstructions,
      feeChargedXlm: pay2.feeChargedXlm,
    },
    oldKeyRejectedAfterRotation: {
      rejected: !oldKeySim.ok,
      errorCode: oldKeySim.errorCode,
    },
  };

  // 10. Pre-approve long-lived (30-day) live demo PO caps on acme_uk for the judge Simulator & Batch Verifier
  const simExpiry = BigInt(Math.floor(Date.now() / 1000)) + THIRTY_DAYS_SECS;
  const demoApprovals = [
    { supplierId: "acme_uk", invoiceId: "INV-DEMO-2026-01", cap: "2500.00" },
    { supplierId: "acme_uk", invoiceId: "INV-BATCH-2026-01", cap: "2500.00" },
    { supplierId: "acme_uk", invoiceId: "INV-BATCH-2026-02", cap: "2500.00" },
    { supplierId: "acme_uk", invoiceId: "INV-BATCH-2026-03", cap: "1000.00" },
  ];
  evidence.demoRun.simulatorApprovals = [];
  for (const item of demoApprovals) {
    const existing = await getApproval(server, contractId, adminKp.publicKey(), item.supplierId, item.invoiceId);
    if (!existing) {
      const res = await invokeContractCall(server, contractId, adminKp, "approve_invoice", [
        nativeToScVal(item.supplierId, { type: "symbol" }),
        nativeToScVal(item.invoiceId, { type: "string" }),
        nativeToScVal(parseCsusd(item.cap), { type: "i128" }),
        nativeToScVal(simExpiry, { type: "u64" }),
      ]);
      console.log(`[10] Approved live demo PO ${item.invoiceId} (cap=${item.cap} CSUSD, 30d): ${res.hash}`);
      evidence.demoRun.simulatorApprovals.push({
        ...item,
        expiry: simExpiry.toString(),
        hash: res.hash,
        url: res.stellarExpertUrl,
      });
    }
  }

  fs.writeFileSync(EVIDENCE_PATH, JSON.stringify(evidence, null, 2) + "\n");
  console.log("\n✅ Wrote v2 evidence.json successfully!");
}

main().catch((err) => {
  console.error(sanitizeSecrets(err?.stack || err?.message || err));
  process.exit(1);
});
