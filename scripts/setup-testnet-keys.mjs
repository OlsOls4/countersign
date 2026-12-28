import fs from "node:fs";
import path from "node:path";
import { Keypair } from "@stellar/stellar-sdk";

const file = path.resolve(import.meta.dirname, "..", ".env.local");
if (fs.existsSync(file)) {
  console.error(".env.local already exists. Refusing to overwrite existing testnet keys.");
  process.exit(1);
}

const lines = ["# Stellar Testnet Demo Keys - NEVER COMMIT"];
const accounts = [];
for (const role of ["ADMIN", "BOOKKEEPER", "ISSUER", "SUPPLIER1", "SUPPLIER2"]) {
  const kp = Keypair.random();
  lines.push(role + "_SECRET=" + kp.secret(), role + "_PUBLIC=" + kp.publicKey());
  accounts.push({ role, publicKey: kp.publicKey() });
}
fs.writeFileSync(file, lines.join("\n") + "\n", { mode: 0o600, flag: "wx" });
console.log("Created ignored .env.local with new testnet-only keys.");

for (const account of accounts) {
  const response = await fetch("https://friendbot.stellar.org?addr=" + encodeURIComponent(account.publicKey));
  if (!response.ok) {
    throw new Error("Friendbot funding failed for " + account.role + " (HTTP " + response.status + "). Fund its public address manually before deploying.");
  }
  console.log("Funded " + account.role + ": " + account.publicKey);
}
