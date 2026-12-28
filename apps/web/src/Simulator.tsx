import { useCallback, useEffect, useRef, useState } from "react";
import { bytesToHex, INVOICE_CONTEXT } from "@countersign/core";
import {
  PRESETS, attackerAddress, checkPaid, dateTime, equalBytes, errorDetails, makeScenario,
  signSupplier, simulateScenario, supplierFor,
  type Fields, type LiveState, type Preset, type Scenario, type Verdict,
} from "./chain";
import { Hex, Icon, message } from "./ui";

export function VerdictPanel({ verdict, busy, error, stale = false, title = "Live Protocol 30 Treasury Verdict", emptyText = "The first simulation starts automatically." }: {
  verdict: Verdict | null; busy: boolean; error?: string | null; stale?: boolean; title?: string; emptyText?: string;
}) {
  const r = verdict?.result;
  const err = r && !r.ok ? errorDetails(r.error) : null;
  const changed = verdict ? !equalBytes(verdict.payload, verdict.signedPayload) : false;
  return <section className="panel verdict-panel" aria-live="polite" aria-busy={busy}>
    <div className="panel-head">
      <div><span className="eyebrow">02 / Treasury response</span><h3>{title}</h3></div>
      <span className="badge neutral">Soroban RPC</span>
    </div>
    <div className="panel-body">
      {busy ? <div className="verdict loading"><span className="spinner"/><div><strong>Simulating on Stellar Testnet</strong><p>Fetching canonical XDR and running the deployed contract.</p></div></div>
      : error ? <div className="verdict warning"><Icon name="x" size={24}/><div><strong>Unable to run simulation</strong><p>{error}</p></div></div>
      : !verdict ? <div className="verdict loading"><div><strong>Waiting for live testnet</strong><p>{emptyText}</p></div></div>
      : <div className={"verdict " + (r!.ok ? "pass" : "reject")}>
        <span className="verdict-icon"><Icon name={r!.ok ? "check" : "x"} size={25}/></span>
        <div>
          <div className="verdict-title">{r!.ok ? "PASS" : "REJECTED"}</div>
          <strong>{r!.ok ? "The treasury would accept this payment" : err!.name}</strong>
          <p>{r!.ok ? "The registered supplier's signature matches every invoice field, and the contract checks passed." : err!.explanation}</p>
        </div>
      </div>}

      {stale && !busy && <p className="notice">The displayed result is out of date. Run the simulation again.</p>}

      {verdict && !busy && !error && <>
        {err && <div className="error-code"><span>Exact RPC error</span><code>{err.raw}</code></div>}
        <div className="metrics">
          <div><span>CPU instructions</span><strong>{r!.cpu !== undefined ? r!.cpu.toLocaleString("en-GB") : "Not reported"}</strong>
            <small>{r!.cpu !== undefined ? (r!.cpu / 1_000_000).toFixed(2) + "% of 100M budget" : "RPC omits resources for failed calls"}</small>
            {r!.cpu !== undefined && <div className="meter"><i style={{ width: Math.min(100, r!.cpu / 1_000_000) + "%" }}/></div>}
          </div>
          <div><span>Estimated fee</span><strong>{r!.fee !== undefined ? ((r!.fee + 100) / 1e7).toFixed(7) + " XLM" : "Not reported"}</strong>
            <small>{r!.fee !== undefined ? "Resource fee + 100 stroop inclusion fee" : "No fee estimate returned"}</small>
          </div>
        </div>
        <dl className="details">
          <div><dt>Contract function</dt><dd><code>{verdict.method}</code></dd></div>
          <div><dt>FIPS 204 context tag</dt><dd><code>{verdict.context}</code></dd></div>
          <div><dt>Browser signature check</dt><dd>{verdict.localValid === null ? "Supplier not registered" : <span className={verdict.localValid ? "text-green" : "text-red"}>{verdict.localValid ? "Valid for registered supplier key" : "Invalid for registered supplier key"}</span>}</dd></div>
          <div><dt>Payload vs. signed payload</dt><dd><span className={changed ? "text-red" : "text-green"}>{changed ? "Changed after signing" : "Identical"}</span></dd></div>
          <div><dt>Simulation ledger</dt><dd>{r!.ledger.toLocaleString("en-GB")} <span className="muted">({r!.elapsedMs} ms)</span></dd></div>
        </dl>
        <Hex bytes={verdict.payload} label="Canonical on-chain XDR payload"/>
        <details className="raw">
          <summary>Signature and RPC details</summary>
          <dl className="details compact">
            <div><dt>Signature length</dt><dd>{verdict.signature.length.toLocaleString("en-GB")} bytes</dd></div>
            <div><dt>Signature prefix</dt><dd><code>{bytesToHex(verdict.signature.slice(0, 24))}...</code></dd></div>
            <div><dt>Context bytes</dt><dd><code>{bytesToHex(new TextEncoder().encode(verdict.context))}</code></dd></div>
          </dl>
          <pre>{JSON.stringify({ status: r!.ok ? "success" : "error", latestLedger: r!.ledger, ...(r!.error ? { error: r!.error } : { cpuInstructions: r!.cpu, minResourceFeeStroops: r!.fee }) }, null, 2)}</pre>
        </details>
      </>}
      <div className="safe-note"><Icon name="lock" size={15}/><span>Read-only simulation. No wallet, no submitted transaction, and no funds moved.</span></div>
    </div>
  </section>;
}

export function Simulator({ live }: { live: LiveState }) {
  const [supplierId, setSupplierId] = useState(() => live.suppliers.find(s => s.supplier_id === "acme_uk")?.supplier_id ?? live.suppliers[0]?.supplier_id ?? "");
  const [preset, setPreset] = useState<Preset>("genuine");
  const [scenario, setScenario] = useState<Scenario | null>(null);
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [paid, setPaid] = useState<{ key: string; value: boolean | null } | null>(null);
  const seq = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  const liveRef = useRef(live);
  liveRef.current = live;

  const invalidate = () => {
    seq.current += 1;
    window.clearTimeout(timer.current);
    return seq.current;
  };

  const run = useCallback(async (sc: Scenario, id: number) => {
    setBusy(true);
    setError(null);
    try {
      const v = await simulateScenario(sc, liveRef.current);
      if (id === seq.current) setVerdict(v);
    } catch (e) {
      if (id === seq.current) { setError(message(e)); setVerdict(null); }
    } finally {
      if (id === seq.current) setBusy(false);
    }
  }, []);

  const choose = useCallback(async (p: Preset, sid: string) => {
    const id = invalidate();
    setPreset(p);
    setBusy(true);
    setError(null);
    setVerdict(null);
    try {
      const sc = await makeScenario(p, liveRef.current, sid);
      if (id !== seq.current) return;
      setScenario(sc);
      setSupplierId(sc.fields.supplierId);
      await run(sc, id);
    } catch (e) {
      if (id === seq.current) {
        setError(message(e));
        setScenario(null);
        setBusy(false);
      }
    }
  }, [run]);

  useEffect(() => {
    void choose("genuine", supplierId);
    return () => { seq.current += 1; window.clearTimeout(timer.current); };
    // Run once when the live dashboard first becomes available.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [choose]);

  const invoiceKey = scenario && scenario.preset !== "rotation" ? scenario.fields.supplierId + "/" + scenario.fields.invoiceId : "";
  useEffect(() => {
    if (!scenario || scenario.preset === "rotation" || !scenario.fields.invoiceId) { setPaid(null); return; }
    let cancelled = false;
    const f = scenario.fields;
    const key = f.supplierId + "/" + f.invoiceId;
    const t = window.setTimeout(() => {
      checkPaid(f.supplierId, f.invoiceId).then(value => {
        if (!cancelled) setPaid({ key, value });
      }).catch(() => { if (!cancelled) setPaid({ key, value: null }); });
    }, 300);
    return () => { cancelled = true; window.clearTimeout(t); };
  }, [invoiceKey, live.updatedAt]);

  function update(next: Scenario) {
    const id = invalidate();
    setScenario(next);
    setBusy(true);
    setError(null);
    timer.current = window.setTimeout(() => { void run(next, id); }, 800);
  }

  function edit(key: keyof Fields, value: string) {
    if (scenario) update({ ...scenario, fields: { ...scenario.fields, [key]: value } });
  }

  async function resign() {
    if (!scenario) return;
    const id = invalidate();
    setBusy(true);
    setError(null);
    try {
      const signed = await signSupplier(scenario.fields, liveRef.current);
      if (id !== seq.current) return;
      const next = { ...scenario, signed, note: "The current fields were signed again in your browser with the registered demo supplier key." };
      setScenario(next);
      await run(next, id);
    } catch (e) {
      if (id === seq.current) { setError(message(e)); setBusy(false); }
    }
  }

  const f = scenario?.fields;
  const original = scenario?.signed.fields;
  const isRotation = preset === "rotation";
  const supplier = live.suppliers.find(s => s.supplier_id === (f?.supplierId ?? supplierId));
  const active = PRESETS.find(p => p.id === preset)!;
  const changed = (k: keyof Fields) => !!f && !!original && f[k] !== original[k];

  function field(key: keyof Fields, label: string, opts: { full?: boolean; mono?: boolean; readOnly?: boolean } = {}) {
    return <label className={"field " + (opts.full ? "full " : "") + (changed(key) ? "changed" : "")}>
      <span>{label}{changed(key) && <em>Changed after signing</em>}</span>
      <input value={f?.[key] ?? ""} onChange={e => edit(key, e.target.value)} disabled={!f}
        readOnly={opts.readOnly} className={opts.mono ? "mono" : ""} spellCheck={false} autoComplete="off"
        inputMode={key === "amount" ? "decimal" : undefined}/>
    </label>;
  }

  return <div>
    <div className="preset-grid" role="group" aria-label="Invoice simulation presets">
      {PRESETS.map((p, i) => <button type="button" key={p.id} className={"preset " + (preset === p.id ? "selected " : "") + (p.id === "genuine" ? "good" : "bad")}
        aria-pressed={preset === p.id} onClick={() => void choose(p.id, supplierId)}>
        <span className="preset-num">{i === 0 ? <Icon name="check" size={14}/> : String(i + 1).padStart(2, "0")}</span>
        <span>{p.title}</span>
      </button>)}
    </div>
    <div className="split">
      <section className="panel">
        <div className="panel-head">
          <div><span className="eyebrow">01 / Incoming request</span><h3>{isRotation ? "Requested Key and Payout Change" : "Incoming Supplier Invoice"}</h3></div>
          <span className={"badge " + (preset === "genuine" ? "green" : "amber")}>{preset === "genuine" ? "Genuine" : "Attack preset"}</span>
        </div>
        <div className="panel-body">
          <p className="scenario-description">{scenario?.note ?? active.description}</p>
          <div className="form-grid">
            <label className="field full"><span>Supplier</span>
              <select value={supplierId} onChange={e => { setSupplierId(e.target.value); void choose(preset, e.target.value); }}>
                {live.suppliers.map(s => <option key={s.supplier_id} value={s.supplier_id}>{s.name} ({s.supplier_id})</option>)}
              </select>
            </label>
            {!isRotation && field("invoiceId", "Invoice ID", { mono: true })}
            {!isRotation && field("amount", "Amount (CSUSD)", { mono: true })}
            {isRotation && <>
              <div className="field"><span>Rotation nonce</span><div className="readonly mono">{scenario?.signed.nonce?.toString() ?? "..."}</div></div>
              <div className="field"><span>Proposed new key</span><div className="readonly mono">Attacker ML-DSA-44</div></div>
            </>}
            {field("recipient", isRotation ? "Proposed payout address" : "Payout address", { full: true, mono: true })}
            {field("muxedId", "Reconciliation muxed ID", { mono: true })}
            {field("expiry", "Expiry (Unix seconds)", { mono: true })}
          </div>
          <div className="field-meta">
            <span>{f && /^\d+$/.test(f.expiry) && Number(f.expiry) < 8640000000000 ? "Expires " + dateTime(Number(f.expiry)) : "Enter a valid expiry"}</span>
            {!isRotation && <span>On-chain invoice status: <strong>{paid && paid.key === invoiceKey ? paid.value === null ? "Unavailable" : paid.value ? "Paid" : "Unpaid" : "Checking..."}</strong></span>}
          </div>

          {scenario && <div className="signature-box">
            <div className="signature-top"><Icon name="key" size={16}/><strong>ML-DSA-44 signature</strong><span>{scenario.signed.signature.length.toLocaleString("en-GB")} bytes</span></div>
            <code>{bytesToHex(scenario.signed.signature.slice(0, 32))}...</code>
            <div className="signature-bottom"><span>Signer: {scenario.signed.signer}</span><span>{scenario.signed.context || INVOICE_CONTEXT}</span></div>
          </div>}

          <div className="actions">
            <button className="button primary" disabled={!scenario} onClick={() => { if (scenario) { const id = invalidate(); void run(scenario, id); } }}>Run live simulation <Icon name="arrow" size={16}/></button>
            <button className="button" disabled={!scenario} onClick={() => { if (scenario) update({ ...scenario, fields: { ...scenario.signed.fields } }); }}>Restore signed fields</button>
          </div>
          {!isRotation && <div className="secondary-actions">
            <button className="text-btn" disabled={!scenario} onClick={() => void resign()}>Sign current fields as demo supplier</button>
            {supplier && scenario && <button className="text-btn" onClick={() => edit("recipient", attackerAddress(BigInt(supplier.muxed_id)))}>Insert alternate W... address</button>}
          </div>}
          <p className="hint">Edit any field to simulate it again. Edits keep the original signature, just like an intercepted invoice. {supplier && !isRotation && <>Registered payout: <span className="mono">{supplierFor(live, supplier.supplier_id).payout.slice(0, 10)}...</span></>}</p>
        </div>
      </section>
      <VerdictPanel verdict={verdict} busy={busy} error={error}/>
    </div>
  </div>;
}
