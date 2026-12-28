import { useState } from "react";
import { bytesToHex, hexToBytes, INVOICE_CONTEXT } from "@countersign/core";
import {
  attackerAddress,
  baseFields,
  errorDetails,
  money,
  short,
  signSupplier,
  simulateScenario,
  supplierFor,
  type Fields,
  type LiveState,
  type Verdict,
} from "./chain";
import { Icon, message } from "./ui";

interface BatchItem {
  label: string;
  fields: Fields;
  signatureHex: string;
  signedPayloadHex: string;
  signedFields: Fields;
  note: string;
}

interface BatchResult {
  item: BatchItem;
  verdict?: Verdict;
  error?: string;
}

export function BatchVerifier({ live }: { live: LiveState | null }) {
  const [items, setItems] = useState<BatchItem[]>([]);
  const [results, setResults] = useState<BatchResult[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function verifyBatch(batch: BatchItem[]) {
    if (!live) return;
    setItems(batch);
    setBusy(true);
    setErr(null);
    try {
      const out = await Promise.all(
        batch.map(async (item): Promise<BatchResult> => {
          try {
            const verdict = await simulateScenario(
              item.fields,
              {
                signature: hexToBytes(item.signatureHex),
                payload: hexToBytes(item.signedPayloadHex),
                fields: item.signedFields,
                signer: "Batch signed invoice",
                context: INVOICE_CONTEXT,
              },
              live,
            );
            return { item, verdict };
          } catch (e) {
            return { item, error: message(e) };
          }
        }),
      );
      setResults(out);
    } catch (e) {
      setErr(message(e));
    } finally {
      setBusy(false);
    }
  }

  async function loadSampleBatch() {
    if (!live) return;
    setBusy(true);
    setErr(null);
    try {
      const s = supplierFor(live, "acme_uk");
      const paid = live.invoices.find((i) => i.paid && i.supplierId === "acme_uk") ?? live.invoices.find((i) => i.paid);

      // 1. Valid two-sided invoice (1,800 CSUSD <= 2,500 on-chain PO cap)
      const f1 = baseFields(s, live, "INV-BATCH-2026-01", "1800.00");
      const s1 = await signSupplier(f1, live);

      // 2. Tampered payout address (2,200 CSUSD <= 2,500 cap, swapped payout)
      const f2Orig = baseFields(s, live, "INV-BATCH-2026-02", "2200.00");
      const s2 = await signSupplier(f2Orig, live);
      const f2Tampered = { ...f2Orig, recipient: attackerAddress(BigInt(f2Orig.muxedId)) };

      // 3. Over buyer PO cap (1,500 CSUSD > 1,000 on-chain PO cap, valid supplier signature!)
      const f3 = baseFields(s, live, "INV-BATCH-2026-03", "1500.00");
      const s3 = await signSupplier(f3, live);

      // 4. Duplicate replay (already settled on-chain)
      const f4 = baseFields(s, live, paid?.invoiceId ?? "INV-2026-REPLAY", paid?.amount ?? "2500.00");
      const s4 = await signSupplier(f4, live);

      const batch: BatchItem[] = [
        {
          label: "1. Genuine supplier invoice",
          fields: f1,
          signedFields: f1,
          signatureHex: bytesToHex(s1.signature),
          signedPayloadHex: bytesToHex(s1.payload),
          note: "Within 2,500.00 CSUSD PO cap with valid ML-DSA-44 signature.",
        },
        {
          label: "2. Redirected payout phishing",
          fields: f2Tampered,
          signedFields: f2Orig,
          signatureHex: bytesToHex(s2.signature),
          signedPayloadHex: bytesToHex(s2.payload),
          note: "Payout address swapped after supplier signed.",
        },
        {
          label: "3. Over buyer PO cap",
          fields: f3,
          signedFields: f3,
          signatureHex: bytesToHex(s3.signature),
          signedPayloadHex: bytesToHex(s3.payload),
          note: "Valid supplier signature, but 1,500.00 exceeds 1,000.00 PO cap.",
        },
        {
          label: "4. Duplicate invoice replay",
          fields: f4,
          signedFields: f4,
          signatureHex: bytesToHex(s4.signature),
          signedPayloadHex: bytesToHex(s4.payload),
          note: "Already settled on Stellar Testnet.",
        },
      ];
      await verifyBatch(batch);
    } catch (e) {
      setErr(message(e));
      setBusy(false);
    }
  }

  function exportJson() {
    if (!items.length) return;
    const blob = new Blob([JSON.stringify(items, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "countersign-signed-batch.json";
    a.click();
    URL.revokeObjectURL(url);
  }

  async function importJson(file: File | null) {
    if (!file || !live) return;
    try {
      const parsed = JSON.parse(await file.text()) as BatchItem[];
      if (!Array.isArray(parsed) || !parsed.length) throw new Error("JSON must be a non-empty array of signed invoices.");
      await verifyBatch(parsed);
    } catch (e) {
      setErr(message(e));
    }
  }

  const passCount = results.filter((r) => r.verdict?.result.ok).length;
  const failCount = results.filter((r) => r.error || (r.verdict && !r.verdict.result.ok)).length;

  return (
    <section id="batch" className="section">
      <div className="section-head">
        <div>
          <span className="eyebrow">Batch verification</span>
          <h2>Batch Signed-Invoice Import &amp; Verify</h2>
        </div>
        <p>Finance teams can drop a batch of supplier-signed invoices and verify every PO cap and Protocol 30 ML-DSA-44 signature live against Stellar Testnet before releasing a single payout.</p>
      </div>

      <div className="panel">
        <div className="panel-head">
          <div className="batch-actions">
            <button className="button primary" disabled={!live || busy} onClick={() => void loadSampleBatch()}>
              {busy ? "Verifying 4 invoices on Testnet..." : "Load Sample 4-Invoice Batch"}
            </button>
            <label className="button file-btn">
              Import JSON
              <input
                type="file"
                accept="application/json"
                disabled={!live || busy}
                onChange={(e) => void importJson(e.target.files?.[0] ?? null)}
              />
            </label>
            <button className="button" disabled={!items.length} onClick={exportJson}>
              Export JSON
            </button>
          </div>
          {results.length > 0 && !busy && (
            <div className="batch-summary">
              <span className="badge green">{passCount} PASS</span>
              <span className="badge red">{failCount} REJECTED</span>
            </div>
          )}
        </div>

        <div className="panel-body">
          {err && <p className="field-error" role="alert">{err}</p>}
          {!results.length && !busy && (
            <p className="hint">
              Click <strong>Load Sample 4-Invoice Batch</strong> to run 4 live Stellar Testnet RPC simulations in parallel: 1 genuine two-sided invoice (PASS), 1 swapped payout address (REJECTED), 1 over buyer PO cap (REJECTED), and 1 duplicate replay (REJECTED).
            </p>
          )}
          {busy && (
            <div className="verdict loading">
              <span className="spinner" />
              <div>
                <strong>Running 4 live Soroban RPC simulations</strong>
                <p>Checking on-chain buyer PO caps and Protocol 30 ML-DSA-44 signatures.</p>
              </div>
            </div>
          )}
          {results.length > 0 && !busy && (
            <div className="batch-grid">
              {results.map(({ item, verdict, error }) => {
                const ok = Boolean(verdict?.result.ok);
                const info = verdict && !ok
                  ? errorDetails(verdict.result.error, {
                      fields: item.fields,
                      signed: {
                        signature: hexToBytes(item.signatureHex),
                        payload: hexToBytes(item.signedPayloadHex),
                        fields: item.signedFields,
                        signer: "Batch",
                        context: INVOICE_CONTEXT,
                      },
                      approval: verdict.approval,
                      method: "pay",
                    })
                  : null;
                const sigOk = verdict?.localValid === true;
                const capOk = ok || (verdict?.approval && BigInt(Math.round(Number(item.fields.amount) * 1e7)) <= verdict.approval.max_amount && !verdict.alreadyPaid);
                return (
                  <article key={item.fields.invoiceId + item.label} className={"batch-card " + (ok ? "pass" : "reject")}>
                    <div className="batch-card-top">
                      <div>
                        <strong>{item.label}</strong>
                        <span className="mono batch-id">{item.fields.invoiceId}</span>
                      </div>
                      <span className={"badge " + (ok ? "green" : "red")}>
                        <Icon name={ok ? "check" : "x"} size={12} />
                        {ok ? "PASS" : "REJECTED"}
                      </span>
                    </div>
                    <div className="batch-meta">
                      <span>Amount: <strong>{item.fields.amount} CSUSD</strong></span>
                      <span>Payout: <code>{short(item.fields.recipient, 7, 5)}</code></span>
                      {verdict?.approval && (
                        <span>PO Cap: <strong>{money(verdict.approval.max_amount)} CSUSD</strong></span>
                      )}
                    </div>
                    <div className="two-sided-pills">
                      <span className={"pill " + (capOk ? "pass" : "fail")}>
                        1. Buyer PO Cap: {verdict?.alreadyPaid ? "Consumed" : capOk ? "Within cap" : "Blocked"}
                      </span>
                      <span className={"pill " + (sigOk ? "pass" : "fail")}>
                        2. Supplier ML-DSA-44: {sigOk ? "Valid" : "Rejected"}
                      </span>
                    </div>
                    <p className="batch-verdict-text">
                      {error ? error : ok ? "Both on-chain PO cap and Protocol 30 ML-DSA-44 signature passed." : info?.headline}
                    </p>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
