import { useEffect, useRef, useState } from "react";
import { INVOICE_CONTEXT, generateMlDsa44Keypair, signInvoicePayload, verifyWithContext, type MlDsa44Keypair } from "@countersign/core";
import { baseFields, fingerprint, invoicePayload, simulatePayment, supplierFor, type Fields, type LiveState, type Verdict } from "./chain";
import { CodeValue, Icon, message } from "./ui";
import { VerdictPanel } from "./Simulator";

interface LabSigned {
  fields: Fields;
  payload: Uint8Array;
  signature: Uint8Array;
  key: MlDsa44Keypair;
  signingMs: number;
}

export function BrowserLab({ live }: { live: LiveState }) {
  const [key, setKey] = useState<MlDsa44Keypair | null>(null);
  const [fp, setFp] = useState("");
  const [supplierId, setSupplierId] = useState(() => live.suppliers[0]?.supplier_id ?? "");
  const [fields, setFields] = useState<Fields | null>(() => live.suppliers[0] ? baseFields(live.suppliers[0], live) : null);
  const [signed, setSigned] = useState<LabSigned | null>(null);
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [ownValid, setOwnValid] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const seq = useRef(0);

  useEffect(() => () => { seq.current += 1; }, []);

  async function generate() {
    const id = ++seq.current;
    setBusy(true); setError(null);
    try {
      await new Promise(r => setTimeout(r, 20));
      const k = generateMlDsa44Keypair();
      const hash = await fingerprint(k.publicKey);
      if (id !== seq.current) return;
      setKey(k); setFp(hash); setSigned(null); setVerdict(null); setOwnValid(null); setStale(false);
    } catch (e) { if (id === seq.current) setError(message(e)); }
    finally { if (id === seq.current) setBusy(false); }
  }

  async function execute(resign: boolean) {
    if (!key || !fields) return;
    const id = ++seq.current;
    setBusy(true); setError(null); setStale(false);
    try {
      let current = signed;
      if (resign || !current) {
        const payload = await invoicePayload(fields);
        const start = performance.now();
        const signature = signInvoicePayload(payload, key.secretKey);
        current = { fields: { ...fields }, payload, signature, key, signingMs: performance.now() - start };
        if (id !== seq.current) return;
        setSigned(current);
      }
      const v = await simulatePayment(fields, current.signature, live, current.payload);
      const valid = verifyWithContext(current.signature, v.payload, current.key.publicKey, INVOICE_CONTEXT);
      if (id !== seq.current) return;
      setVerdict(v); setOwnValid(valid);
    } catch (e) {
      if (id === seq.current) { setError(message(e)); setVerdict(null); setOwnValid(null); }
    } finally {
      if (id === seq.current) setBusy(false);
    }
  }

  function edit(k: keyof Fields, value: string) {
    if (!fields) return;
    setFields({ ...fields, [k]: value });
    if (verdict) setStale(true);
  }

  return <section id="browser-signing" className="section">
    <div className="section-head">
      <div><span className="eyebrow">Bring your own key</span><h2>Sign live in your browser</h2></div>
      <p>Generate a fresh ML-DSA-44 keypair, sign the exact XDR returned by the deployed contract, and see how the treasury treats an unregistered signer.</p>
    </div>
    <div className="split">
      <div className="panel">
        <div className="panel-head"><div><span className="eyebrow">Ephemeral browser key</span><h3>Independent signing lab</h3></div><span className="badge neutral">FIPS 204</span></div>
        <div className="panel-body">
          <div className="lab-key">
            <div className="lab-key-icon"><Icon name="key" size={21}/></div>
            <div className="grow">
              <strong>{key ? "Fresh ML-DSA-44 keypair generated" : "No browser key generated yet"}</strong>
              {key ? <div className="lab-fingerprint"><span>SHA-256</span><CodeValue value={fp}/></div> : <p>The private key stays in this page's memory and disappears when you reload.</p>}
              {key && <p>{key.publicKey.length.toLocaleString("en-GB")} byte public key. Not registered with the treasury.</p>}
            </div>
          </div>
          <button className="button" onClick={() => void generate()} disabled={busy}><Icon name="key" size={16}/>{key ? "Generate another keypair" : "Generate ML-DSA-44 keypair"}</button>

          {fields && <div className="form-grid lab-fields">
            <label className="field full"><span>Supplier to impersonate</span>
              <select disabled={busy} value={supplierId} onChange={e => {
                const id = e.target.value;
                setSupplierId(id);
                setFields(baseFields(supplierFor(live, id), live));
                setSigned(null); setVerdict(null); setOwnValid(null); setStale(false);
              }}>
                {live.suppliers.map(s => <option key={s.supplier_id} value={s.supplier_id}>{s.name} ({s.supplier_id})</option>)}
              </select>
            </label>
            <label className="field"><span>Invoice ID</span><input className="mono" disabled={busy} value={fields.invoiceId} onChange={e => edit("invoiceId", e.target.value)}/></label>
            <label className="field"><span>Amount (CSUSD)</span><input className="mono" disabled={busy} inputMode="decimal" value={fields.amount} onChange={e => edit("amount", e.target.value)}/></label>
            <label className="field full"><span>Payout address</span><input className="mono" disabled={busy} value={fields.recipient} onChange={e => edit("recipient", e.target.value)}/></label>
          </div>}

          <div className="actions">
            <button className="button primary" disabled={!key || !fields || busy} onClick={() => void execute(true)}>Fetch payload, sign and simulate</button>
            <button className="button" disabled={!signed || busy} onClick={() => void execute(false)}>Verify with existing signature</button>
          </div>

          {signed && <div className="lab-results">
            <div><span>1. Live contract <code>signing_payload</code></span><strong>{signed.payload.length} bytes fetched</strong></div>
            <div><span>2. Signed in browser</span><strong>{signed.signature.length.toLocaleString("en-GB")} bytes in {signed.signingMs.toFixed(1)} ms</strong></div>
            <div><span>3. Verify with your new public key</span><strong className={ownValid === null ? "" : ownValid ? "text-green" : "text-red"}>{ownValid === null ? "Not checked" : ownValid ? "Valid signature" : "Invalid signature"}</strong></div>
          </div>}
          <p className="hint">A fresh key produces a cryptographically valid signature for that key. The treasury still rejects it because only the registered supplier key can authorize payments. Change a field and choose "Verify with existing signature" to test tampering.</p>
        </div>
      </div>
      <VerdictPanel verdict={verdict} busy={busy} error={error} stale={stale} title="Browser Key Treasury Verdict" emptyText="Generate a keypair, then sign and simulate an invoice."/>
    </div>
  </section>;
}
