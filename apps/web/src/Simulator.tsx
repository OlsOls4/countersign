import { useCallback, useEffect, useRef, useState } from "react";
import { INVOICE_CONTEXT, parseCsusd } from "@countersign/core";
import {
  PRESETS,
  attackerAddress,
  checkPaid,
  dateTime,
  equalBytes,
  errorDetails,
  fieldsMatchSigned,
  makeScenario,
  money,
  proofForPreset,
  short,
  signSupplier,
  simulateScenario,
  supplierFor,
  type Fields,
  type LiveState,
  type Preset,
  type Scenario,
  type Signed,
  type Verdict,
} from "./chain";
import { Ext, Hex, Icon, message } from "./ui";

export function VerdictPanel({
  verdict,
  fields,
  signed,
  preset,
  busy,
  error,
  stale = false,
  title = "Live Protocol 30 Treasury Verdict",
  emptyText = "Starting live Stellar Testnet simulation...",
}: {
  verdict: Verdict | null;
  fields?: Fields | null;
  signed?: Signed | null;
  preset?: Preset;
  busy: boolean;
  error?: string | null;
  stale?: boolean;
  title?: string;
  emptyText?: string;
}) {
  const r = verdict?.result;
  const err =
    r && !r.ok
      ? errorDetails(r.error, {
          fields: fields ?? undefined,
          signed: signed ?? undefined,
          approval: verdict?.approval,
          method: verdict?.method,
        })
      : null;
  const changed = verdict ? !equalBytes(verdict.payload, verdict.signedPayload) : false;
  const proof = preset ? proofForPreset(preset) : null;

  // Compute side-by-side diff for tampered fields or PO cap exceeded
  const recipientDiff =
    fields && signed && fields.recipient !== signed.fields.recipient
      ? { label: "Payout address", original: signed.fields.recipient, changed: fields.recipient }
      : null;
  const amountDiff =
    fields && signed && fields.amount !== signed.fields.amount
      ? { label: "Invoice amount", original: signed.fields.amount + " CSUSD", changed: fields.amount + " CSUSD" }
      : null;
  const capExceeded =
    err?.name === "ExceedsApprovedCap" && verdict?.approval && fields
      ? {
          label: "Buyer PO cap vs. requested amount",
          original: money(verdict.approval.max_amount) + " CSUSD (approved cap)",
          changed: fields.amount + " CSUSD (requested)",
        }
      : null;

  // Two-sided approval status badges
  const isRotation = verdict?.method === "propose_rotation";
  let buyerStatus: { ok: boolean; text: string } = { ok: false, text: "Not checked" };
  if (verdict && !isRotation) {
    if (verdict.alreadyPaid) {
      buyerStatus = { ok: false, text: "Already paid & consumed" };
    } else if (!verdict.approval || !verdict.approval.active) {
      buyerStatus = { ok: false, text: "No active PO approval" };
    } else {
      let reqStroops = 0n;
      try {
        reqStroops = fields ? parseCsusd(fields.amount) : 0n;
      } catch {
        reqStroops = 0n;
      }
      if (reqStroops > verdict.approval.max_amount) {
        buyerStatus = {
          ok: false,
          text: `Exceeded (${fields?.amount} > ${money(verdict.approval.max_amount)} cap)`,
        };
      } else {
        buyerStatus = {
          ok: true,
          text: `Approved up to ${money(verdict.approval.max_amount)} CSUSD`,
        };
      }
    }
  } else if (isRotation) {
    buyerStatus = { ok: true, text: "Cooling-off guard active" };
  }

  const supplierStatus: { ok: boolean; text: string } =
    verdict?.localValid === true
      ? { ok: true, text: "Verified (FIPS 204 ML-DSA-44)" }
      : { ok: false, text: "Rejected (tampered or wrong key)" };

  return (
    <section id="verdict-card" className="panel verdict-panel" aria-live="polite" aria-busy={busy}>
      <div className="panel-head">
        <div>
          <span className="eyebrow">02 / Treasury response</span>
          <h3>{title}</h3>
        </div>
        <span className="badge neutral">Live Soroban RPC</span>
      </div>
      <div className="panel-body">
        {busy ? (
          <div className="verdict loading">
            <span className="spinner" />
            <div>
              <strong>Simulating on Stellar Testnet</strong>
              <p>Running Protocol 30 ML-DSA-44 and buyer PO cap checks on the deployed contract.</p>
            </div>
          </div>
        ) : error ? (
          <div className="verdict warning">
            <Icon name="x" size={24} />
            <div>
              <strong>Unable to run simulation</strong>
              <p>{error}</p>
            </div>
          </div>
        ) : !verdict ? (
          <div className="verdict loading">
            <div>
              <strong>Waiting for live testnet</strong>
              <p>{emptyText}</p>
            </div>
          </div>
        ) : (
          <div className={"verdict " + (r!.ok ? "pass" : "reject")}>
            <span className="verdict-icon">
              <Icon name={r!.ok ? "check" : "x"} size={24} />
            </span>
            <div>
              <div className="verdict-title">{r!.ok ? "PASS" : "REJECTED"}</div>
              <strong>
                {r!.ok
                  ? "Payment approved. Both your on-chain PO cap and your supplier's post-quantum signature passed."
                  : err!.headline}
              </strong>
              <p>{r!.ok ? "Funds would transfer to the supplier's registered payout account with zero manual overrides." : err!.explanation}</p>
            </div>
          </div>
        )}

        {stale && !busy && <p className="notice">Fields changed since the last check. Click Simulate on Testnet to refresh.</p>}

        {verdict && !busy && !error && (
          <>
            <div className="two-sided-box" aria-label="Two-sided verification checks">
              <div className={"check-card " + (buyerStatus.ok ? "pass" : "fail")}>
                <span className="check-label">1. Buyer PO Cap (On-Chain)</span>
                <strong>
                  <Icon name={buyerStatus.ok ? "check" : "x"} size={14} />
                  {buyerStatus.text}
                </strong>
              </div>
              <div className={"check-card " + (supplierStatus.ok ? "pass" : "fail")}>
                <span className="check-label">2. Supplier ML-DSA-44 Signature (Protocol 30)</span>
                <strong>
                  <Icon name={supplierStatus.ok ? "check" : "x"} size={14} />
                  {supplierStatus.text}
                </strong>
              </div>
            </div>

            {(recipientDiff || amountDiff || capExceeded) && (
              <div className="diff-box" aria-label="Original vs changed values">
                {[recipientDiff, amountDiff, capExceeded]
                  .filter((x): x is { label: string; original: string; changed: string } => Boolean(x))
                  .map((d) => (
                    <div key={d.label} className="diff-row">
                      <span className="diff-title">{d.label}</span>
                      <div className="diff-cols">
                        <div className="diff-orig">
                          <small>Original signed / approved</small>
                          <code>{d.original.length > 30 ? short(d.original, 10, 8) : d.original}</code>
                        </div>
                        <div className="diff-changed">
                          <small>Submitted value</small>
                          <code>{d.changed.length > 30 ? short(d.changed, 10, 8) : d.changed}</code>
                        </div>
                      </div>
                    </div>
                  ))}
              </div>
            )}

            {proof && (
              <div className="inline-proof">
                <div>
                  <span className="inline-proof-label">{proof.label}</span>
                  <Ext href={proof.url} className="mono">
                    Stellar Expert tx {short(proof.hash, 10, 6)}
                  </Ext>
                </div>
                {proof.cpu && (
                  <div className="inline-proof-metrics">
                    <span>
                      <strong>{(proof.cpu / 1_000_000).toFixed(2)}M</strong> CPU ({(proof.cpu / 1_000_000).toFixed(1)}% budget)
                    </span>
                    {proof.feeXlm && (
                      <span>
                        <strong>{proof.feeXlm} XLM</strong> measured fee
                      </span>
                    )}
                  </div>
                )}
              </div>
            )}

            <details className="disclosure">
              <summary>Technical details (RPC error, CPU/fee, XDR &amp; signature bytes)</summary>
              {err && (
                <div className="error-code">
                  <span>Exact Soroban RPC error</span>
                  <code>{err.raw}</code>
                </div>
              )}
              <div className="metrics">
                <div>
                  <span>Simulated CPU instructions</span>
                  <strong>{r!.cpu !== undefined ? r!.cpu.toLocaleString("en-GB") : "Omitted on failed call"}</strong>
                  <small>
                    {r!.cpu !== undefined
                      ? (r!.cpu / 1_000_000).toFixed(2) + "% of 100M Soroban budget"
                      : "Soroban RPC omits resource metering on reverted simulations"}
                  </small>
                  {r!.cpu !== undefined && (
                    <div className="meter">
                      <i style={{ width: Math.min(100, r!.cpu / 1_000_000) + "%" }} />
                    </div>
                  )}
                </div>
                <div>
                  <span>Estimated network fee</span>
                  <strong>{r!.fee !== undefined ? ((r!.fee + 100) / 1e7).toFixed(7) + " XLM" : "Omitted on failed call"}</strong>
                  <small>{r!.fee !== undefined ? "Resource fee + 100 stroop inclusion fee" : "See measured testnet proof above"}</small>
                </div>
              </div>
              <dl className="details">
                <div>
                  <dt>Contract function</dt>
                  <dd>
                    <code>{verdict.method}</code>
                  </dd>
                </div>
                <div>
                  <dt>FIPS 204 context tag</dt>
                  <dd>
                    <code>{verdict.context}</code>
                  </dd>
                </div>
                <div>
                  <dt>Payload vs. signed payload</dt>
                  <dd>
                    <span className={changed ? "text-red" : "text-green"}>
                      {changed ? "Changed after signing" : "Identical"}
                    </span>
                  </dd>
                </div>
                <div>
                  <dt>Canonical XDR payload ({verdict.payload.length} bytes)</dt>
                  <dd>
                    <Hex bytes={verdict.payload} label="Canonical payload hex" />
                  </dd>
                </div>
                <div>
                  <dt>ML-DSA-44 signature ({verdict.signature.length} bytes)</dt>
                  <dd>
                    <Hex bytes={verdict.signature} label="Signature hex" />
                  </dd>
                </div>
              </dl>
            </details>
          </>
        )}
      </div>
    </section>
  );
}

export function Simulator({ live, onBusy }: { live: LiveState | null; onBusy?: () => void }) {
  const [preset, setPreset] = useState<Preset>("recipient");
  const [scenario, setScenario] = useState<Scenario | null>(null);
  const [fields, setFields] = useState<Fields | null>(null);
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [lookup, setLookup] = useState<{ id: string; sup: string; busy: boolean; paid: boolean | null; err: string | null }>({
    id: "",
    sup: "",
    busy: false,
    paid: null,
    err: null,
  });
  const started = useRef(false);
  const req = useRef(0);

  const runPreset = useCallback(
    async (p: Preset, supplierId?: string, state = live) => {
      if (!state?.suppliers.length) return;
      const id = ++req.current;
      const sup = supplierId ?? fields?.supplierId ?? state.suppliers[0].supplier_id;
      setPreset(p);
      setBusy(true);
      setErr(null);
      setStale(false);
      try {
        const sc = await makeScenario(p, state, sup);
        if (id !== req.current) return;
        setScenario(sc);
        setFields(sc.fields);
        const v = await simulateScenario(sc.fields, sc.signed, state);
        if (id !== req.current) return;
        setVerdict(v);
        onBusy?.();
      } catch (e) {
        if (id === req.current) setErr(message(e));
      } finally {
        if (id === req.current) setBusy(false);
      }
    },
    [fields?.supplierId, live, onBusy],
  );

  useEffect(() => {
    if (!live || started.current || !live.suppliers.length) return;
    started.current = true;
    const paid = live.invoices[0];
    setLookup((l) => ({
      ...l,
      sup: paid?.supplierId ?? live.suppliers[0].supplier_id,
      id: paid?.invoiceId ?? "",
    }));
    // Default to Phishing Attack: Swapped Payout Address so judges see a live refusal in 3 seconds
    void runPreset("recipient", live.suppliers[0].supplier_id, live);
  }, [live, runPreset]);

  async function runCurrent(nextFields = fields, nextSigned = scenario?.signed) {
    if (!live || !nextFields || !nextSigned) return;
    const id = ++req.current;
    setBusy(true);
    setErr(null);
    setStale(false);
    try {
      const v = await simulateScenario(nextFields, nextSigned, live);
      if (id === req.current) setVerdict(v);
    } catch (e) {
      if (id === req.current) setErr(message(e));
    } finally {
      if (id === req.current) setBusy(false);
    }
  }

  async function resign() {
    if (!live || !fields || !scenario) return;
    const id = ++req.current;
    setBusy(true);
    setErr(null);
    setStale(false);
    try {
      const signed = await signSupplier(fields, live);
      if (id !== req.current) return;
      setPreset("genuine");
      setScenario({ preset: "genuine", fields: { ...fields }, signed });
      const v = await simulateScenario(fields, signed, live);
      if (id === req.current) setVerdict(v);
    } catch (e) {
      if (id === req.current) setErr(message(e));
    } finally {
      if (id === req.current) setBusy(false);
    }
  }

  function edit(patch: Partial<Fields>) {
    if (!fields) return;
    const next = { ...fields, ...patch };
    setFields(next);
    setStale(true);
    // Reset "Attack preset" badge when user restores fields to valid signed values
    if (scenario && (preset === "recipient" || preset === "amount") && fieldsMatchSigned(next, scenario.signed)) {
      setPreset("genuine");
    }
  }

  function mutate(kind: "recipient" | "amount") {
    if (!fields) return;
    const next =
      kind === "recipient"
        ? { ...fields, recipient: attackerAddress(BigInt(fields.muxedId || "0")) }
        : { ...fields, amount: "25000.00" };
    setPreset(kind);
    setFields(next);
    void runCurrent(next);
  }

  async function checkInvoice() {
    if (!lookup.id.trim()) return;
    setLookup((l) => ({ ...l, busy: true, err: null }));
    try {
      const paid = await checkPaid(lookup.sup, lookup.id.trim());
      setLookup((l) => ({ ...l, busy: false, paid }));
    } catch (e) {
      setLookup((l) => ({ ...l, busy: false, paid: null, err: message(e) }));
    }
  }

  const isRot = scenario?.signed.context === ROTATION_CONTEXT_CHECK(scenario);
  const currentPreset = PRESETS.find((p) => p.id === preset)!;
  const tampered =
    Boolean(fields && scenario && !fieldsMatchSigned(fields, scenario.signed));
  const showAttackBadge = tampered || currentPreset.isAttack;

  return (
    <section id="simulator" className="section simulator-section">
      <div className="section-head compact-head">
        <div>
          <span className="eyebrow">Live two-sided attack simulator</span>
          <h2>Test an attack live on Stellar Testnet</h2>
        </div>
        <p>Every click runs a real Soroban RPC simulation against the deployed Protocol 30 contract. No wallet required.</p>
      </div>

      <div className="preset-grid" role="group" aria-label="Attack and invoice scenarios">
        {PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            disabled={!live || busy}
            aria-pressed={preset === p.id}
            className={"preset " + (preset === p.id ? "active " : "") + (p.isAttack ? "attack" : "ok")}
            onClick={() => void runPreset(p.id)}
          >
            <Icon name={p.isAttack ? "x" : "check"} size={15} />
            <span>{p.short}</span>
          </button>
        ))}
      </div>

      <div className="mobile-status-bar">
        <span className={"badge " + (busy ? "neutral" : verdict?.result.ok ? "green" : "red")}>
          {busy ? "Simulating..." : verdict?.result.ok ? "PASS on Testnet" : "REJECTED on Testnet"}
        </span>
        <a href="#verdict-card" className="jump-link">
          Jump to verdict <Icon name="arrow" size={14} />
        </a>
      </div>

      <div className="split">
        <section className="panel">
          <div className="panel-head">
            <div>
              <span className="eyebrow">01 / {isRot ? "Rotation request" : "Signed invoice"}</span>
              <h3>{currentPreset.title}</h3>
            </div>
            <span className={"badge " + (showAttackBadge ? "red" : "green")}>
              {tampered ? "Modified after signing" : currentPreset.isAttack ? "Attack preset" : "Signed intact"}
            </span>
          </div>
          <div className="panel-body">
            <p className="hint">{scenario?.note ?? currentPreset.description}</p>
            {fields ? (
              <>
                <div className="form-grid">
                  <label className="field">
                    <span>Supplier</span>
                    <select
                      value={fields.supplierId}
                      disabled={busy}
                      onChange={(e) => void runPreset(preset, e.target.value)}
                    >
                      {live?.suppliers.map((s) => (
                        <option key={s.supplier_id} value={s.supplier_id}>
                          {s.name} ({s.supplier_id})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field">
                    <span>Invoice ID</span>
                    <input
                      value={fields.invoiceId}
                      disabled={isRot}
                      onChange={(e) => edit({ invoiceId: e.target.value })}
                    />
                  </label>
                  <label className="field">
                    <span>Amount (CSUSD test dollars)</span>
                    <input
                      value={fields.amount}
                      disabled={isRot}
                      onChange={(e) => edit({ amount: e.target.value })}
                    />
                  </label>
                  <label className="field">
                    <span>Payment reference (muxed ID)</span>
                    <input
                      value={fields.muxedId}
                      onChange={(e) => edit({ muxedId: e.target.value })}
                    />
                  </label>
                  <label className="field full">
                    <span>{isRot ? "Proposed payout address" : "Payout address (M... or W...)"}</span>
                    <input
                      className="mono"
                      value={fields.recipient}
                      onChange={(e) => edit({ recipient: e.target.value })}
                    />
                  </label>
                  <label className="field full">
                    <span>
                      Payment deadline <small>(Unix {fields.expiry} / {dateTime(Number(fields.expiry))})</small>
                    </span>
                    <input
                      className="mono"
                      value={fields.expiry}
                      onChange={(e) => edit({ expiry: e.target.value })}
                    />
                  </label>
                </div>

                {!isRot && (
                  <div className="tamper-bar">
                    <span>Quick edit:</span>
                    <button type="button" className="chip" disabled={busy} onClick={() => mutate("recipient")}>
                      Swap payout address
                    </button>
                    <button type="button" className="chip" disabled={busy} onClick={() => mutate("amount")}>
                      Inflate amount 10x
                    </button>
                    {tampered && scenario && (
                      <button
                        type="button"
                        className="chip"
                        disabled={busy}
                        onClick={() => {
                          setFields({ ...scenario.signed.fields });
                          setPreset("genuine");
                          void runCurrent(scenario.signed.fields);
                        }}
                      >
                        Restore original
                      </button>
                    )}
                  </div>
                )}

                <div className="actions">
                  <button
                    type="button"
                    className="button primary"
                    disabled={!live || busy}
                    onClick={() => void runCurrent()}
                  >
                    {busy ? "Simulating..." : "Simulate on Testnet"}
                  </button>
                  {!isRot && (
                    <button
                      type="button"
                      className="button"
                      disabled={!live || busy}
                      onClick={() => void resign()}
                    >
                      Re-sign as supplier
                    </button>
                  )}
                </div>

                {scenario && (
                  <div className="sig-box">
                    <div>
                      <span>Signed by</span>
                      <strong>{scenario.signed.signer}</strong>
                    </div>
                    <div>
                      <span>ML-DSA-44 signature ({scenario.signed.signature.length} bytes)</span>
                      <Hex bytes={scenario.signed.signature} label="Signature hex" />
                    </div>
                  </div>
                )}
              </>
            ) : (
              <p className="hint">{live ? "Preparing signed invoice..." : "Connecting to Stellar Testnet..."}</p>
            )}
          </div>
        </section>

        <VerdictPanel
          verdict={verdict}
          fields={fields}
          signed={scenario?.signed}
          preset={preset}
          busy={busy}
          error={err}
          stale={stale}
        />
      </div>

      <div className="panel lookup-panel">
        <div className="lookup-head">
          <strong>Live on-chain replay lookup</strong>
          <span>Check whether an invoice ID has already been settled in the deployed contract.</span>
        </div>
        <div className="lookup">
          <label className="field">
            <span>Supplier</span>
            <select
              value={lookup.sup}
              onChange={(e) => setLookup((l) => ({ ...l, sup: e.target.value, paid: null }))}
            >
              {live?.suppliers.map((s) => (
                <option key={s.supplier_id} value={s.supplier_id}>
                  {s.supplier_id}
                </option>
              ))}
            </select>
          </label>
          <label className="field grow">
            <span>Invoice ID</span>
            <input
              value={lookup.id}
              onChange={(e) => setLookup((l) => ({ ...l, id: e.target.value, paid: null }))}
              placeholder="INV-2026-..."
            />
          </label>
          <button
            type="button"
            className="button"
            disabled={!live || lookup.busy || !lookup.id.trim()}
            onClick={() => void checkInvoice()}
          >
            {lookup.busy ? "Checking..." : "Check paid status"}
          </button>
          {lookup.paid !== null && (
            <span className={"badge " + (lookup.paid ? "red" : "green")}>
              {lookup.paid ? "Already paid (replay blocked)" : "Unpaid"}
            </span>
          )}
          {lookup.err && <span className="field-error">{lookup.err}</span>}
        </div>
      </div>
    </section>
  );
}

function ROTATION_CONTEXT_CHECK(sc: Scenario | null): string {
  return sc?.signed.context === INVOICE_CONTEXT ? "__none__" : sc?.signed.context ?? "__none__";
}
