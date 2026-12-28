import { useMemo, useState } from "react";
import { encodeMuxedContract } from "@countersign/core";
import {
  CONTRACT, TOKEN, BOOKKEEPER, accountUrl, checkPaid, contractUrl, dateTime, duration,
  evidence, short, txUrl, type LiveState,
} from "./chain";
import { CodeValue, Ext, Icon, message } from "./ui";

type Category = "payment" | "refusal" | "rotation" | "setup";
interface Row {
  id: string;
  title: string;
  detail: string;
  category: Category;
  status: "success" | "failed" | "simulated";
  hash?: string;
}

const d = evidence.demoRun;
const rot = d.rotationLifecycle;

export const proofRows: Row[] = [
  { id: "pay1", title: "Valid bookkeeper payment", detail: d.validInvoicePayment.invoiceId + " / 2,500.00 CSUSD", category: "payment", status: "success", hash: d.validInvoicePayment.hash },
  { id: "recipient", title: "Tampered recipient", detail: d.tamperedRecipientRefusal.errorCode, category: "refusal", status: "failed", hash: d.tamperedRecipientRefusal.onChainFailedTx.hash },
  { id: "amount", title: "Tampered amount", detail: d.tamperedAmountRefusal.errorCode, category: "refusal", status: "failed", hash: d.tamperedAmountRefusal.onChainFailedTx.hash },
  { id: "replay", title: "Replayed invoice", detail: d.replayedInvoiceRefusal.errorCode, category: "refusal", status: "failed", hash: d.replayedInvoiceRefusal.onChainFailedTx.hash },
  { id: "forged", title: "Forged rotation", detail: d.forgedRotationRefusal.errorCode, category: "refusal", status: "failed", hash: d.forgedRotationRefusal.onChainFailedTx.hash },
  { id: "propose0", title: "Rotation proposed", detail: "Signed by current supplier key / nonce 0", category: "rotation", status: "success", hash: rot.proposeNonce0.hash },
  { id: "early", title: "Early finalization blocked", detail: rot.earlyFinalizeBlocked.errorCode, category: "refusal", status: "simulated" },
  { id: "cancel", title: "Rotation cancelled", detail: "Admin cancelled / nonce advanced to 1", category: "rotation", status: "success", hash: rot.adminCancel.hash },
  { id: "propose1", title: "Rotation re-proposed", detail: "New supplier signature / nonce 1", category: "rotation", status: "success", hash: rot.proposeNonce1.hash },
  { id: "finalize", title: "Rotation finalized", detail: "Applied after the cooling-off period", category: "rotation", status: "success", hash: rot.finalizeAfterCooldown.hash },
  { id: "pay2", title: "Post-rotation payment", detail: rot.postRotationPayWithNewKey.invoiceId + " / 900.00 CSUSD", category: "payment", status: "success", hash: rot.postRotationPayWithNewKey.hash },
  { id: "oldkey", title: "Old supplier key rejected", detail: rot.oldKeyRejectedAfterRotation.errorCode, category: "refusal", status: "simulated" },
  { id: "mint", title: "Issue demo CSUSD", detail: "Self-issued testnet token", category: "setup", status: "success", hash: evidence.setupTransactions.mintCsusdToAdmin.hash },
  { id: "bookkeeper", title: "Enable delegated bookkeeper", detail: "Treasury admin granted payment-only role", category: "setup", status: "success", hash: evidence.setupTransactions.enableBookkeeper.hash },
  { id: "deposit", title: "Fund treasury", detail: "100,000.00 CSUSD deposited", category: "setup", status: "success", hash: evidence.setupTransactions.depositTreasury100kCsusd.hash },
  { id: "register1", title: "Register acme_uk", detail: "15 second demonstration cooling-off period", category: "setup", status: "success", hash: d.registerSupplier.hash },
  { id: "register2", title: "Register north_fab", detail: "24 hour cooling-off period", category: "setup", status: "success", hash: d.registerShowcaseSupplier.hash },
];

export function ProofLedger() {
  const [filter, setFilter] = useState<"all" | Category>("all");
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  const rows = useMemo(() => proofRows.filter(r =>
    (filter === "all" ? r.category !== "setup" : r.category === filter) &&
    (r.title + " " + r.detail + " " + (r.hash ?? "")).toLowerCase().includes(query.trim().toLowerCase())
  ), [filter, query]);

  const filters: { id: "all" | Category; label: string }[] = [
    { id: "all", label: "Demo activity" },
    { id: "payment", label: "Payments" },
    { id: "refusal", label: "Refusals" },
    { id: "rotation", label: "Rotations" },
    { id: "setup", label: "Deployment setup" },
  ];

  function download() {
    const blob = new Blob([JSON.stringify(evidence, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = "countersign-evidence.json"; a.click();
    URL.revokeObjectURL(url);
  }

  return <section id="proof" className="section">
    <div className="section-head">
      <div><span className="eyebrow">Public evidence</span><h2>Verified On-Chain Proof Ledger</h2></div>
      <p>Recorded transactions from the live Stellar Testnet demonstration. Failed attack transactions are included as proof that the network rejected them.</p>
    </div>
    <div className="panel">
      <div className="table-toolbar">
        <div className="tabs" role="group" aria-label="Filter proof ledger">
          {filters.map(f => <button key={f.id} className={filter === f.id ? "active" : ""} aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>{f.label}</button>)}
        </div>
        <input className="search" type="search" aria-label="Search transactions" placeholder="Search transactions..." value={query} onChange={e => setQuery(e.target.value)}/>
      </div>
      <div className="table-scroll">
        <table className="proof-table">
          <thead><tr><th>Event</th><th>Result</th><th>Details</th><th>Stellar Expert</th></tr></thead>
          <tbody>
            {rows.map(r => <ProofRow key={r.id} row={r} expanded={expanded === r.id} toggle={() => setExpanded(expanded === r.id ? null : r.id)}/>)}
            {rows.length === 0 && <tr><td colSpan={4} className="empty">No matching transactions.</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="table-footer">
        <span>{rows.length} entries / Recorded {dateTime(Math.floor(Date.parse(evidence.generatedAt) / 1000))}</span>
        <button className="text-btn" onClick={download}>Download evidence.json</button>
      </div>
    </div>
  </section>;
}

function ProofRow({ row, expanded, toggle }: { row: Row; expanded: boolean; toggle: () => void }) {
  return <>
    <tr className={expanded ? "expanded" : ""}>
      <td><button className="row-toggle" aria-expanded={expanded} onClick={toggle}><span className="chevron">{expanded ? "v" : ">"}</span>{row.title}</button></td>
      <td>{row.status === "success" ? <span className="badge green">Success</span> : row.status === "failed" ? <span className="badge red">Rejected on-chain</span> : <span className="badge amber">Rejected in simulation</span>}</td>
      <td className={row.category === "refusal" ? "mono detail-cell" : "detail-cell"}>{row.detail}</td>
      <td>{row.hash ? <Ext href={txUrl(row.hash)} className="mono">{short(row.hash, 8, 6)}</Ext> : <span className="muted">No transaction submitted</span>}</td>
    </tr>
    {expanded && <tr className="detail-row"><td colSpan={4}>
      <div><strong>{row.title}</strong><p>{row.status === "failed" ? "This transaction was submitted to Stellar Testnet and recorded as FAILED. The attempted change did not take effect." : row.status === "simulated" ? "This refusal was verified by Soroban RPC simulation only. No transaction hash exists for this check." : "This transaction completed successfully on Stellar Testnet."}</p>
      {row.hash && <CodeValue value={row.hash} full/>}</div>
    </td></tr>}
  </>;
}

export function Registry({ live, now }: { live: LiveState | null; now: number }) {
  const [lookupSupplier, setLookupSupplier] = useState("acme_uk");
  const [lookupId, setLookupId] = useState(evidence.demoRun.validInvoicePayment.invoiceId);
  const [lookup, setLookup] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  async function lookupInvoice() {
    setChecking(true); setLookup(null);
    try {
      const paid = await checkPaid(lookupSupplier, lookupId.trim());
      setLookup(paid ? "Paid on-chain. Any further payment for this invoice ID will be rejected." : "No paid record found on-chain for this supplier and invoice ID.");
    } catch (e) { setLookup("Lookup failed: " + message(e)); }
    finally { setChecking(false); }
  }

  return <section id="suppliers" className="section">
    <div className="section-head">
      <div><span className="eyebrow">Live contract state</span><h2>Supplier Registry and Cooling-Off Controls</h2></div>
      <p>Every payout change needs the supplier's current ML-DSA-44 signature and a waiting period during which the treasury admin can cancel it.</p>
    </div>
    {!live ? <div className="panel panel-body muted">Waiting for supplier data from Stellar Testnet.</div> : <div className="supplier-grid">
      {live.suppliers.map(s => {
        const p = live.pending[s.supplier_id];
        const remaining = p ? Number(p.effective_at) - now / 1000 : 0;
        return <article className="panel supplier" key={s.supplier_id}>
          <div className="supplier-head">
            <div className="avatar">{s.name.slice(0, 2).toUpperCase()}</div>
            <div className="grow"><h3>{s.name}</h3><code className="muted">{s.supplier_id}</code></div>
            <span className={"badge " + (s.active ? "green" : "red")}>{s.active ? "Active" : "Paused"}</span>
          </div>
          <dl className="details">
            <div><dt>ML-DSA-44 public key</dt><dd><CodeValue value={live.fingerprints[s.supplier_id]}/><small>SHA-256 fingerprint / {s.pk.length.toLocaleString("en-GB")} bytes</small></dd></div>
            <div><dt>Registered payout</dt><dd><CodeValue value={s.payout}/><small>{s.payout.startsWith("W") ? "Protocol 30 muxed contract" : s.payout.startsWith("M") ? "Muxed Stellar account" : "Stellar address"}</small></dd></div>
            <div><dt>MuxedAddress ID</dt><dd><code>{String(s.muxed_id)}</code></dd></div>
            <div><dt>Rotation nonce</dt><dd><code>{String(s.rotation_nonce)}</code></dd></div>
            <div><dt>Cooling-off window</dt><dd><span className="inline"><Icon name="clock" size={14}/>{duration(Number(s.rotation_delay_secs))}</span>{Number(s.rotation_delay_secs) < 3600 && <small>Shortened for the live demo</small>}</dd></div>
            <div><dt>Registered</dt><dd>{dateTime(s.registered_at)}</dd></div>
          </dl>
          <div className={"pending " + (p ? "has-pending" : "")}>
            <strong>{p ? remaining > 0 ? "Rotation pending: " + duration(remaining) + " remaining" : "Rotation ready to finalize" : "No pending rotation"}</strong>
            {p ? <>
              <span>New payout <CodeValue value={p.new_payout}/></span>
              <span>Muxed ID {String(p.new_muxed_id)} / nonce {String(p.nonce)}</span>
              <span>Effective {dateTime(p.effective_at)}</span>
            </> : <span>Payments continue to the registered payout address.</span>}
          </div>
        </article>;
      })}
    </div>}

    <div className="lower-grid">
      <div className="panel panel-body">
        <h3>Separated treasury roles</h3>
        <div className="role">
          <div><strong>Treasury admin</strong><p>Registers suppliers, enables or removes bookkeepers, pauses suppliers, cancels pending rotations, and withdraws funds.</p></div>
          {live && <Ext href={accountUrl(live.admin)} className="mono">{short(live.admin)}</Ext>}
        </div>
        <div className="role">
          <div><strong>Delegated bookkeeper {live && <span className={"badge " + (live.bookkeeperEnabled ? "green" : "red")}>{live.bookkeeperEnabled ? "Enabled" : "Disabled"}</span>}</strong><p>Can submit supplier-signed invoices for payment. Cannot register suppliers, change payout details, cancel rotations, or withdraw treasury funds.</p></div>
          <Ext href={accountUrl(BOOKKEEPER)} className="mono">{short(BOOKKEEPER)}</Ext>
        </div>
        <div className="role">
          <div><strong>Supplier</strong><p>Signs invoices and rotation requests with ML-DSA-44. Anyone can relay a valid signed rotation or finalize it after cooling off; neither action bypasses the supplier signature.</p></div>
        </div>
      </div>
      <div className="panel panel-body">
        <h3>Invoice settlement status</h3>
        <div className="invoice-list">
          {live?.invoices.map(i => <div key={i.invoiceId}>
            <div><code>{i.invoiceId}</code><small>{i.supplierId} / {Number(i.amount).toLocaleString("en-GB", { minimumFractionDigits: 2 })} CSUSD</small></div>
            <span className={"badge " + (i.paid ? "green" : "neutral")}>{i.paid ? "Paid" : "Unpaid"}</span>
          </div>)}
          {!live && <p className="muted">Loading invoice status...</p>}
        </div>
        <form className="lookup" onSubmit={e => { e.preventDefault(); void lookupInvoice(); }}>
          <label className="field"><span>Supplier</span><select value={lookupSupplier} onChange={e => setLookupSupplier(e.target.value)}>
            {(live?.suppliers.map(s => s.supplier_id) ?? ["acme_uk", "north_fab"]).map(s => <option key={s}>{s}</option>)}
          </select></label>
          <label className="field grow"><span>Check another invoice ID</span><input className="mono" value={lookupId} onChange={e => setLookupId(e.target.value)} required/></label>
          <button className="button" disabled={checking}>{checking ? "Checking..." : "Check"}</button>
        </form>
        {lookup && <p className="hint" role="status">{lookup}</p>}
        <div className="muxed-note">
          <strong>Protocol 30 reconciliation addresses</strong>
          <p>The contract supports G..., M..., C..., and W... payout addresses. The two registered demo suppliers currently use M... accounts. A W... address attaches the same kind of reconciliation ID to a contract.</p>
          <details><summary>Show an example W... encoding</summary><CodeValue value={encodeMuxedContract(CONTRACT, 1001n)} full/><small>Encoding example only, using the CounterSign contract ID. This is not a registered supplier payout.</small></details>
          <p className="token-line">Settlement token: <Ext href={contractUrl(TOKEN)} className="mono">CSUSD {short(TOKEN)}</Ext></p>
        </div>
      </div>
    </div>
  </section>;
}

export const comparison: [string, string, string, string][] = [
  ["Swapped payout address", "Partial", "Partial", "Stopped"],
  ["Tampered invoice amount", "No", "No", "Stopped"],
  ["Invoice replay", "No", "No", "Stopped"],
  ["Compromised bookkeeper", "Partial", "Partial", "Limited"],
  ["Unauthorized address change", "Partial", "No", "Stopped"],
  ["Future quantum signature forgery", "No", "No", "Protected"],
];

export function Why() {
  return <section id="why" className="section">
    <div className="section-head">
      <div><span className="eyebrow">Why CounterSign</span><h2>Verify the invoice, not just the recipient</h2></div>
      <p>An approved address does not prove that a supplier approved a particular amount or invoice. CounterSign binds all of those details to one supplier signature.</p>
    </div>
    <div className="panel table-scroll">
      <table className="comparison">
        <thead><tr><th>Threat</th><th>Static Allowlist</th><th>Payee-Name Check</th><th className="highlight">CounterSign</th></tr></thead>
        <tbody>{comparison.map(row => <tr key={row[0]}>
          <th scope="row">{row[0]}</th>
          {row.slice(1).map((v, i) => <td key={i} className={i === 2 ? "highlight" : ""}><span className={"compare " + (v === "Stopped" || v === "Protected" ? "yes" : v === "No" ? "no" : "partial")}>{v === "Stopped" || v === "Protected" ? <Icon name="check" size={14}/> : null}{v}</span></td>)}
        </tr>)}</tbody>
      </table>
    </div>
    <p className="hint comparison-note">Partial means the control only helps in some cases. A compromised bookkeeper can still submit legitimate unpaid invoices, so CounterSign limits rather than eliminates that risk. Quantum protection applies to supplier invoice and rotation signatures.</p>
    <div className="scope">
      <Icon name="shield" size={22}/>
      <div><h3>Honest scope</h3>
        <ul>
          <li>Outer Stellar network transaction signatures remain Ed25519. Native post-quantum accounts are planned for 2027.</li>
          <li>Initial supplier key registration requires an out-of-band check to confirm the key belongs to the supplier.</li>
          <li>CSUSD is a self-issued testnet demo token with no real value.</li>
          <li>The demo supplier ML-DSA-44 keys are public, deterministic test fixtures, also published in the demo script. Production suppliers must keep their own private keys. This dashboard never submits transactions.</li>
        </ul>
      </div>
    </div>
  </section>;
}
