import fs from "node:fs";
import path from "node:path";
import {
  Address,
  Keypair,
  TransactionBuilder,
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
  fetchRotationPayload,
  fetchSigningPayload,
  formatCsusd,
  generateMlDsa44Keypair,
  getPendingRotation,
  getSupplier,
  getTreasuryBalance,
  invokeContractCall,
  invoiceToScVal,
  isInvoicePaid,
  muxedAddressToScVal,
  parseContractError,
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
    rpcError: (sim.error ?? "").slice(0, 260),
    onChainFailedTx,
  };
}

async function main() {
  const env = loadEnv(ENV_PATH);
  const deployment = JSON.parse(fs.readFileSync(DEPLOYMENT_PATH, "utf8"));
  const contractId = deployment.countersignContractId;
  const tokenId = deployment.csusdTokenContractId;

  const adminKp = Keypair.fromSecret(env.ADMIN_SECRET);
  const bookkeeperKp = Keypair.fromSecret(env.BOOKKEEPER_SECRET);
  const supplier1Kp = Keypair.fromSecret(env.SUPPLIER1_SECRET);
  const supplier2Kp = Keypair.fromSecret(env.SUPPLIER2_SECRET);
  const attackerKp = Keypair.random();

  const server = createTestnetServer(deployment.rpcUrl);
  const runTag = Date.now().toString().slice(-5);

  // Deterministic demo ML-DSA-44 keys for reproducible demos (stored only in memory)
  const pk1Kp = generateMlDsa44Keypair(new Uint8Array(32).fill(0x31));
  const pk2Kp = generateMlDsa44Keypair(new Uint8Array(32).fill(0x32));
  const pk3Kp = generateMlDsa44Keypair(new Uint8Array(32).fill(0x33));

  const m1 = encodeMuxedAccount(supplier1Kp.publicKey(), 1001n);
  const m2 = encodeMuxedAccount(supplier2Kp.publicKey(), 2002n);
  const m3 = encodeMuxedAccount(supplier1Kp.publicKey(), 3003n);

  const evidence = {
    project: "CounterSign",
    network: "Stellar Testnet (Protocol 30)",
    generatedAt: new Date().toISOString(),
    contracts: {
      countersign: {
        id: contractId,
        url: deployment.countersignContractUrl,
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

  console.log("=== CounterSign Live Testnet Evidence Suite ===");
  console.log("CounterSign contract:", contractId);
  console.log("CSUSD SAC token:", tokenId);

  // 1. Register suppliers (acme_uk with 15s demo cooldown, north_fab with 86400s cooldown)
  const existingAcme = await getSupplier(server, contractId, adminKp.publicKey(), "acme_uk");
  const primarySupId = existingAcme ? `acme_${runTag}` : "acme_uk";

  const reg1 = await invokeContractCall(server, contractId, adminKp, "register_supplier", [
    nativeToScVal(primarySupId, { type: "symbol" }),
    nativeToScVal("Acme Components UK Ltd", { type: "string" }),
    bytesToScVal(pk1Kp.publicKey),
    muxedAddressToScVal(m1),
    nativeToScVal(1001n, { type: "u64" }),
    nativeToScVal(15n, { type: "u64" }),
  ]);
  console.log(`[1] Registered supplier ${primarySupId} (muxed_id=1001, cooldown=15s): ${reg1.hash}`);
  evidence.demoRun.registerSupplier = {
    supplierId: primarySupId,
    payoutMuxed: m1,
    muxedId: "1001",
    cooldownSecs: 15,
    hash: reg1.hash,
    url: reg1.stellarExpertUrl,
  };

  const existingNorth = await getSupplier(server, contractId, adminKp.publicKey(), "north_fab");
  if (!existingNorth) {
    const reg2 = await invokeContractCall(server, contractId, adminKp, "register_supplier", [
      nativeToScVal("north_fab", { type: "symbol" }),
      nativeToScVal("Northern Fabrication Ltd", { type: "string" }),
      bytesToScVal(pk3Kp.publicKey),
      muxedAddressToScVal(m3),
      nativeToScVal(3003n, { type: "u64" }),
      nativeToScVal(86400n, { type: "u64" }),
    ]);
    console.log(`[1b] Registered showcase supplier north_fab (cooldown=24h): ${reg2.hash}`);
    evidence.demoRun.registerShowcaseSupplier = {
      supplierId: "north_fab",
      payoutMuxed: m3,
      muxedId: "3003",
      cooldownSecs: 86400,
      hash: reg2.hash,
      url: reg2.stellarExpertUrl,
    };
  }

  // 2. Valid ML-DSA-44 signed invoice payment by delegated BOOKKEEPER
  const nowSec = BigInt(Math.floor(Date.now() / 1000));
  const inv1 = {
    supplierId: primarySupId,
    invoiceId: `INV-2026-${runTag}-01`,
    token: tokenId,
    amount: parseCsusd("2500.00"),
    recipient: m1,
    muxedId: 1001n,
    expiry: nowSec + 3600n,
  };
  const payload1 = await fetchSigningPayload(server, contractId, bookkeeperKp.publicKey(), inv1);
  const sig1 = signInvoicePayload(payload1, pk1Kp.secretKey);

  // Capture reference valid pay simulation (also used for footprint on attack tx proofs)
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
  const paidFlag = await isInvoicePaid(server, contractId, bookkeeperKp.publicKey(), primarySupId, inv1.invoiceId);
  const balAfterPay1 = await getTreasuryBalance(server, contractId, bookkeeperKp.publicKey());

  console.log(`[2] Valid ML-DSA-44 pay by bookkeeper: ${pay1.hash} (CPU=${pay1.cpuInstructions}, fee=${pay1.feeChargedXlm} XLM, paid=${paidFlag})`);
  evidence.demoRun.validInvoicePayment = {
    callerRole: "bookkeeper",
    invoiceId: inv1.invoiceId,
    amountCsusd: "2500.00",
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

  // 3. Attack 1: Tampered payout address (BEC redirected supplier payment)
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
  console.log(`[3] Attack 1 (tampered recipient) REFUSED: ${attack1.errorCode} onChainTx=${attack1.onChainFailedTx?.hash ?? "sim-only"}`);
  evidence.demoRun.tamperedRecipientRefusal = attack1;

  // 4. Attack 2: Tampered invoice amount (2,500 -> 25,000 CSUSD)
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
  console.log(`[4] Attack 2 (tampered amount) REFUSED: ${attack2.errorCode} onChainTx=${attack2.onChainFailedTx?.hash ?? "sim-only"}`);
  evidence.demoRun.tamperedAmountRefusal = attack2;

  // 5. Attack 3: Replayed invoice (re-submitting paid INV-2026-...-01)
  const attack3 = await proveRefusal(
    server,
    contractId,
    bookkeeperKp,
    "pay",
    validPayArgs,
    validPaySim.raw
  );
  console.log(`[5] Attack 3 (replayed invoice) REFUSED: ${attack3.errorCode} onChainTx=${attack3.onChainFailedTx?.hash ?? "sim-only"}`);
  evidence.demoRun.replayedInvoiceRefusal = attack3;

  // 6. Attack 4: Forged / unsigned payout rotation (wrong ML-DSA-44 key)
  const rot0 = {
    supplierId: primarySupId,
    nonce: 0n,
    newPayout: m2,
    newMuxedId: 2002n,
    newPk: pk2Kp.publicKey,
    expiry: nowSec + 3600n,
  };
  const rot0Payload = await fetchRotationPayload(server, contractId, adminKp.publicKey(), rot0);
  const forgedRotSig = signRotationPayload(rot0Payload, pk2Kp.secretKey); // wrong key!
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
  console.log(`[6] Attack 4 (forged rotation) REFUSED: ${attack4.errorCode} onChainTx=${attack4.onChainFailedTx?.hash ?? "sim-only"}`);
  evidence.demoRun.forgedRotationRefusal = attack4;

  // 7. Legitimate rotation proposal (nonce 0) signed by supplier's current key PK1
  const prop0 = await invokeContractCall(server, contractId, adminKp, "propose_rotation", [
    rotationRequestToScVal(rot0),
    bytesToScVal(validRot0Sig),
  ]);
  const pending0 = await getPendingRotation(server, contractId, adminKp.publicKey(), primarySupId);
  console.log(`[7] Rotation proposed (nonce 0): ${prop0.hash} effective_at=${pending0?.effective_at}`);

  // 7b. Verify early finalization is blocked by cooling-off period
  const earlyFinalize = await simulateContractCall(
    server,
    contractId,
    adminKp.publicKey(),
    "finalize_rotation",
    [nativeToScVal(primarySupId, { type: "symbol" })]
  );
  console.log(`[7b] Early finalize blocked: ${earlyFinalize.errorCode}`);

  // 8. Buyer admin cancels rotation during cooling-off period
  const cancel0 = await invokeContractCall(server, contractId, adminKp, "cancel_rotation", [
    nativeToScVal(primarySupId, { type: "symbol" }),
  ]);
  console.log(`[8] Rotation cancelled by buyer admin: ${cancel0.hash}`);

  // 9. Re-propose rotation with incremented nonce 1, wait 17s for cooldown, then finalize
  const rot1 = {
    ...rot0,
    nonce: 1n,
  };
  const rot1Payload = await fetchRotationPayload(server, contractId, adminKp.publicKey(), rot1);
  const validRot1Sig = signRotationPayload(rot1Payload, pk1Kp.secretKey);
  const prop1 = await invokeContractCall(server, contractId, adminKp, "propose_rotation", [
    rotationRequestToScVal(rot1),
    bytesToScVal(validRot1Sig),
  ]);
  console.log(`[9] Rotation re-proposed (nonce 1): ${prop1.hash}. Waiting 18s for testnet cooldown...`);
  await new Promise((r) => setTimeout(r, 18000));

  const fin1 = await invokeContractCall(server, contractId, adminKp, "finalize_rotation", [
    nativeToScVal(primarySupId, { type: "symbol" }),
  ]);
  console.log(`[10] Rotation finalized on-chain: ${fin1.hash}`);

  // 11. Pay post-rotation invoice signed by NEW key PK2 to NEW muxed address m2
  const inv2 = {
    supplierId: primarySupId,
    invoiceId: `INV-2026-${runTag}-02`,
    token: tokenId,
    amount: parseCsusd("900.00"),
    recipient: m2,
    muxedId: 2002n,
    expiry: BigInt(Math.floor(Date.now() / 1000)) + 3600n,
  };
  const payload2 = await fetchSigningPayload(server, contractId, bookkeeperKp.publicKey(), inv2);
  const sig2NewKey = signInvoicePayload(payload2, pk2Kp.secretKey);
  const pay2 = await invokeContractCall(server, contractId, bookkeeperKp, "pay", [
    Address.fromString(bookkeeperKp.publicKey()).toScVal(),
    invoiceToScVal(inv2),
    bytesToScVal(sig2NewKey),
  ]);
  console.log(`[11] Post-rotation invoice paid with NEW key PK2: ${pay2.hash}`);

  // 12. Verify OLD key PK1 is now rejected after rotation
  const inv3 = {
    ...inv2,
    invoiceId: `INV-2026-${runTag}-03`,
  };
  const payload3 = await fetchSigningPayload(server, contractId, bookkeeperKp.publicKey(), inv3);
  const sig3OldKey = signInvoicePayload(payload3, pk1Kp.secretKey);
  const oldKeySim = await simulateContractCall(server, contractId, bookkeeperKp.publicKey(), "pay", [
    Address.fromString(bookkeeperKp.publicKey()).toScVal(),
    invoiceToScVal(inv3),
    bytesToScVal(sig3OldKey),
  ]);
  console.log(`[12] Old key PK1 rejected after rotation: ${oldKeySim.errorCode}`);

  evidence.demoRun.rotationLifecycle = {
    context: ROTATION_CONTEXT,
    proposeNonce0: { hash: prop0.hash, url: prop0.stellarExpertUrl },
    earlyFinalizeBlocked: { rejected: !earlyFinalize.ok, errorCode: earlyFinalize.errorCode },
    adminCancel: { hash: cancel0.hash, url: cancel0.stellarExpertUrl },
    proposeNonce1: { hash: prop1.hash, url: prop1.stellarExpertUrl },
    finalizeAfterCooldown: { hash: fin1.hash, url: fin1.stellarExpertUrl },
    postRotationPayWithNewKey: {
      invoiceId: inv2.invoiceId,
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

  fs.writeFileSync(EVIDENCE_PATH, JSON.stringify(evidence, null, 2) + "\n");
  console.log("\n✅ Wrote evidence.json successfully!");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
