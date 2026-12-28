import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import {
  Asset,
  Horizon,
  Keypair,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  Address,
} from "@stellar/stellar-sdk";
import {
  CSUSD_ASSET_CODE,
  TESTNET_HORIZON_URL,
  TESTNET_NETWORK_PASSPHRASE,
  createTestnetServer,
  invokeContractCall,
  parseCsusd,
  stellarExpertContractUrl,
  stellarExpertTxUrl,
} from "@countersign/core";

const ROOT = path.resolve(import.meta.dirname, "..");
const ENV_PATH = path.join(ROOT, ".env.local");
const DEPLOYMENT_PATH = path.join(ROOT, "deployment.json");
const WASM_PATH = path.join(
  ROOT,
  "contracts/countersign/target/wasm32v1-none/release/countersign.wasm"
);

function sanitizeSecrets(text) {
  return String(text ?? "")
    .replace(/--source-account\s+\S+/g, "--source-account [REDACTED]")
    .replace(/S[A-Z2-7]{55}/g, "S[REDACTED]");
}

function runStellarCli(args, sourceSecret) {
  const env = {
    ...process.env,
    PATH: `${process.env.HOME}/.cargo/bin:${process.env.PATH ?? ""}`,
  };
  if (sourceSecret) {
    env.STELLAR_ACCOUNT = sourceSecret;
  }
  try {
    return execFileSync("stellar", args, {
      encoding: "utf8",
      env,
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch (err) {
    const stderr = sanitizeSecrets(err?.stderr ?? "");
    const stdout = sanitizeSecrets(err?.stdout ?? "");
    const msg = sanitizeSecrets(err?.message ?? "stellar CLI failed");
    throw new Error(`stellar ${args.slice(0, 3).join(" ")} failed: ${stderr || stdout || msg}`);
  }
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

async function ensureTrustline(horizon, kp, asset) {
  const acc = await horizon.loadAccount(kp.publicKey());
  const has = acc.balances.some(
    (b) => b.asset_type !== "native" && b.asset_code === asset.code && b.asset_issuer === asset.issuer
  );
  if (has) {
    console.log(`Trustline already exists for ${kp.publicKey().slice(0, 8)}...`);
    return null;
  }
  const tx = new TransactionBuilder(acc, {
    fee: "10000",
    networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
  })
    .addOperation(Operation.changeTrust({ asset }))
    .setTimeout(60)
    .build();
  tx.sign(kp);
  const res = await horizon.submitTransaction(tx);
  console.log(`Trustline created for ${kp.publicKey().slice(0, 8)}... tx=${res.hash}`);
  return res.hash;
}

async function issueCsusd(horizon, issuerKp, destPublic, amountStr, asset) {
  const acc = await horizon.loadAccount(issuerKp.publicKey());
  const tx = new TransactionBuilder(acc, {
    fee: "10000",
    networkPassphrase: TESTNET_NETWORK_PASSPHRASE,
  })
    .addOperation(
      Operation.payment({
        destination: destPublic,
        asset,
        amount: amountStr,
      })
    )
    .setTimeout(60)
    .build();
  tx.sign(issuerKp);
  const res = await horizon.submitTransaction(tx);
  console.log(`Issued ${amountStr} CSUSD to ${destPublic.slice(0, 8)}... tx=${res.hash}`);
  return res.hash;
}

async function main() {
  if (!fs.existsSync(ENV_PATH)) {
    throw new Error(`Missing ${ENV_PATH}. Generate testnet keys first.`);
  }
  const env = loadEnv(ENV_PATH);
  const adminKp = Keypair.fromSecret(env.ADMIN_SECRET);
  const bookkeeperKp = Keypair.fromSecret(env.BOOKKEEPER_SECRET);
  const issuerKp = Keypair.fromSecret(env.ISSUER_SECRET);
  const supplier1Kp = Keypair.fromSecret(env.SUPPLIER1_SECRET);
  const supplier2Kp = Keypair.fromSecret(env.SUPPLIER2_SECRET);

  const horizon = new Horizon.Server(TESTNET_HORIZON_URL);
  const rpcServer = createTestnetServer();
  const csusdAsset = new Asset(CSUSD_ASSET_CODE, issuerKp.publicKey());

  // 1. Ensure CSUSD trustlines for admin, supplier1, supplier2
  await ensureTrustline(horizon, adminKp, csusdAsset);
  await ensureTrustline(horizon, supplier1Kp, csusdAsset);
  await ensureTrustline(horizon, supplier2Kp, csusdAsset);

  // 2. Mint 250,000 CSUSD (testnet demo stablecoin) to admin
  const mintTxHash = await issueCsusd(horizon, issuerKp, adminKp.publicKey(), "250000", csusdAsset);

  // 3. Ensure CSUSD is wrapped as a Stellar Asset Contract (SAC) on testnet
  const assetSpec = `${CSUSD_ASSET_CODE}:${issuerKp.publicKey()}`;
  let csusdTokenContractId;
  try {
    const sacOut = runStellarCli(
      ["contract", "asset", "deploy", "--asset", assetSpec, "--network", "testnet"],
      issuerKp.secret()
    );
    csusdTokenContractId = sacOut.split(/\s+/).pop();
    console.log("CSUSD SAC deployed:", csusdTokenContractId);
  } catch (err) {
    // Already deployed for this issuer; resolve its deterministic SAC contract ID
    const idOut = runStellarCli([
      "contract",
      "asset",
      "id",
      "--asset",
      assetSpec,
      "--network",
      "testnet",
    ]);
    csusdTokenContractId = idOut.split(/\s+/).pop();
    console.log("CSUSD SAC already deployed, reusing:", csusdTokenContractId);
  }

  // 4. Deploy CounterSign v2 Soroban contract with constructor (admin, token)
  const deployOut = runStellarCli(
    [
      "contract",
      "deploy",
      "--wasm",
      WASM_PATH,
      "--network",
      "testnet",
      "--",
      "--admin",
      adminKp.publicKey(),
      "--token",
      csusdTokenContractId,
    ],
    adminKp.secret()
  );
  const countersignContractId = deployOut.split(/\s+/).pop();
  console.log("CounterSign v2 contract deployed:", countersignContractId);

  // 5. Deploy a supplier Soroban receiving vault contract for live Protocol 30 W... muxed payouts
  const vaultOut = runStellarCli(
    [
      "contract",
      "deploy",
      "--wasm",
      WASM_PATH,
      "--network",
      "testnet",
      "--",
      "--admin",
      supplier2Kp.publicKey(),
      "--token",
      csusdTokenContractId,
    ],
    adminKp.secret()
  );
  const supplierVaultContractId = vaultOut.split(/\s+/).pop();
  console.log("Supplier Soroban vault contract deployed:", supplierVaultContractId);

  // 6. Enable delegated bookkeeper
  const bkRes = await invokeContractCall(
    rpcServer,
    countersignContractId,
    adminKp,
    "set_bookkeeper",
    [Address.fromString(bookkeeperKp.publicKey()).toScVal(), nativeToScVal(true, { type: "bool" })]
  );
  console.log("Bookkeeper enabled:", bkRes.hash);

  // 7. Deposit 100,000 CSUSD into CounterSign v2 treasury
  const depRes = await invokeContractCall(
    rpcServer,
    countersignContractId,
    adminKp,
    "deposit",
    [
      Address.fromString(adminKp.publicKey()).toScVal(),
      nativeToScVal(parseCsusd("100000"), { type: "i128" }),
    ]
  );
  console.log("Treasury funded (100,000 CSUSD):", depRes.hash);

  // 8. Extend contract instance TTL (~30 days) for both CounterSign v2 and supplier vault
  for (const cid of [countersignContractId, supplierVaultContractId]) {
    try {
      runStellarCli(
        ["contract", "extend", "--id", cid, "--network", "testnet", "--ledgers-to-extend", "518400"],
        adminKp.secret()
      );
      console.log("Extended TTL for contract:", cid);
    } catch (e) {
      console.warn("TTL extend note:", sanitizeSecrets(e.message).slice(0, 200));
    }
  }

  const deployment = {
    network: "testnet",
    protocol: 30,
    version: "v2",
    rpcUrl: "https://soroban-testnet.stellar.org",
    horizonUrl: TESTNET_HORIZON_URL,
    deployedAt: new Date().toISOString(),
    countersignContractId,
    countersignContractUrl: stellarExpertContractUrl(countersignContractId),
    supplierVaultContractId,
    supplierVaultContractUrl: stellarExpertContractUrl(supplierVaultContractId),
    csusdTokenContractId,
    csusdTokenContractUrl: stellarExpertContractUrl(csusdTokenContractId),
    csusdAssetCode: CSUSD_ASSET_CODE,
    csusdAssetNote: "Self-issued Stellar testnet demo stablecoin (zero real value)",
    csusdIssuer: issuerKp.publicKey(),
    accounts: {
      admin: adminKp.publicKey(),
      bookkeeper: bookkeeperKp.publicKey(),
      supplier1: supplier1Kp.publicKey(),
      supplier2: supplier2Kp.publicKey(),
    },
    setupTransactions: {
      mintCsusdToAdmin: { hash: mintTxHash, url: stellarExpertTxUrl(mintTxHash) },
      enableBookkeeper: { hash: bkRes.hash, url: bkRes.stellarExpertUrl },
      depositTreasury100kCsusd: { hash: depRes.hash, url: depRes.stellarExpertUrl },
    },
  };

  fs.writeFileSync(DEPLOYMENT_PATH, JSON.stringify(deployment, null, 2) + "\n");
  console.log("Wrote deployment.json");
}

main().catch((err) => {
  console.error(sanitizeSecrets(err?.stack || err?.message || err));
  process.exit(1);
});
