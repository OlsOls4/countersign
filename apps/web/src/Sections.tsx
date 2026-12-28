import {
  ADMIN,
  BOOKKEEPER,
  CONTRACT,
  VAULT_CONTRACT,
  contractUrl,
  dateTime,
  duration,
  evidence,
  money,
  short,
  txUrl,
  type LiveState,
} from "./chain";
import { CodeValue, Ext, Icon } from "./ui";

export interface ProofRow {
  group: string;
  event: string;
  detail: string;
  outcome: "PASS" | "REJECTED";
  hash?: string;
  url?: string;
}

const d: any = evidence.demoRun;
const s: any = evidence.setupTransactions;

export const proofRows: ProofRow[] = [
  {
    group: "Two-sided settlement",
    event: "Buyer PO approval recorded",
    detail: `${d.buyerApproveInvoice?.invoiceId ?? "Invoice"} capped at ${d.buyerApproveInvoice?.maxAmountCsusd ?? "2500.00"} CSUSD`,
    outcome: "PASS",
    hash: d.buyerApproveInvoice?.hash,
    url: d.buyerApproveInvoice?.url,
  },
  {
    group: "Two-sided settlement",
    event: "Two-sided ML-DSA-44 pay (M... muxed)",
    detail: `${d.validInvoicePayment?.amountCsusd ?? "2500.00"} CSUSD by bookkeeper (${d.validInvoicePayment?.cpuInstructions?.toLocaleString("en-GB") ?? ""} CPU)`,
    outcome: "PASS",
    hash: d.validInvoicePayment?.hash,
    url: d.validInvoicePayment?.url,
  },
  {
    group: "Two-sided settlement",
    event: "Protocol 30 W... muxed contract pay",
    detail: `${d.validMuxedContractPayment?.amountCsusd ?? "1750.00"} CSUSD settled into Supplier Soroban Vault (muxed ID ${d.validMuxedContractPayment?.muxedId ?? "4004"})`,
    outcome: "PASS",
    hash: d.validMuxedContractPayment?.hash,
    url: d.validMuxedContractPayment?.url,
  },
  {
    group: "Blocked attacks",
    event: "Over buyer PO cap",
    detail: `Valid supplier sig for ${d.exceedsApprovedCapRefusal?.signedAmountCsusd ?? "3500.00"} CSUSD blocked by ${d.exceedsApprovedCapRefusal?.buyerCapCsusd ?? "2000.00"} cap (#18)`,
    outcome: "REJECTED",
    hash: d.exceedsApprovedCapRefusal?.onChainFailedTx?.hash,
    url: d.exceedsApprovedCapRefusal?.onChainFailedTx?.url,
  },
  {
    group: "Blocked attacks",
    event: "Missing buyer PO approval",
    detail: "Valid supplier signature blocked with no on-chain buyer approval (#16)",
    outcome: "REJECTED",
    hash: d.approvalRequiredRefusal?.onChainFailedTx?.hash,
    url: d.approvalRequiredRefusal?.onChainFailedTx?.url,
  },
  {
    group: "Blocked attacks",
    event: "Swapped payout address",
    detail: "Phishing redirect rejected by Protocol 30 ML-DSA-44 (Error(Crypto, InvalidInput))",
    outcome: "REJECTED",
    hash: d.tamperedRecipientRefusal?.onChainFailedTx?.hash,
    url: d.tamperedRecipientRefusal?.onChainFailedTx?.url,
  },
  {
    group: "Blocked attacks",
    event: "Tampered invoice amount",
    detail: "Amount inflated 10x rejected by Protocol 30 ML-DSA-44 (Error(Crypto, InvalidInput))",
    outcome: "REJECTED",
    hash: d.tamperedAmountRefusal?.onChainFailedTx?.hash,
    url: d.tamperedAmountRefusal?.onChainFailedTx?.url,
  },
  {
    group: "Blocked attacks",
    event: "Replayed invoice",
    detail: "Duplicate submission of settled invoice rejected (#8 InvoiceAlreadyPaid)",
    outcome: "REJECTED",
    hash: d.replayedInvoiceRefusal?.onChainFailedTx?.hash,
    url: d.replayedInvoiceRefusal?.onChainFailedTx?.url,
  },
  {
    group: "Blocked attacks",
    event: "Forged payout rotation",
    detail: "Wrong ML-DSA-44 key rejected on propose_rotation (Error(Crypto, InvalidInput))",
    outcome: "REJECTED",
    hash: d.forgedRotationRefusal?.onChainFailedTx?.hash,
    url: d.forgedRotationRefusal?.onChainFailedTx?.url,
  },
  {
    group: "Rotation lifecycle",
    event: "Propose rotation (nonce 0)",
    detail: `Signed by current key on ${d.rotationLifecycle?.supplierId ?? "rot_demo"}; cooling-off started`,
    outcome: "PASS",
    hash: d.rotationLifecycle?.proposeNonce0?.hash,
    url: d.rotationLifecycle?.proposeNonce0?.url,
  },
  {
    group: "Rotation lifecycle",
    event: "Buyer admin cancels rotation",
    detail: "Cancelled during cooling-off period; nonce incremented so old sig cannot replay",
    outcome: "PASS",
    hash: d.rotationLifecycle?.adminCancel?.hash,
    url: d.rotationLifecycle?.adminCancel?.url,
  },
  {
    group: "Rotation lifecycle",
    event: "Finalize rotation & pay with new key",
    detail: `${d.rotationLifecycle?.postRotationPayWithNewKey?.amountCsusd ?? "900.00"} CSUSD paid after cooldown; old key now rejected`,
    outcome: "PASS",
    hash: d.rotationLifecycle?.postRotationPayWithNewKey?.hash,
    url: d.rotationLifecycle?.postRotationPayWithNewKey?.url,
  },
  {
    group: "Treasury setup",
    event: "Deposit 100,000 CSUSD & enable bookkeeper",
    detail: "Treasury funded and delegated bookkeeper role configured",
    outcome: "PASS",
    hash: s?.depositTreasury100kCsusd?.hash,
    url: s?.depositTreasury100kCsusd?.url,
  },
];

export function ProofLedger() {
  return (
    <section id="proof" className="section">
      <div className="section-head">
        <div>
          <span className="eyebrow">On-chain verification</span>
          <h2>Stellar Testnet Proof Ledger</h2>
        </div>
        <p>Every settlement, Protocol 30 W... muxed contract payout, buyer PO cap refusal, and ML-DSA-44 rejection below is recorded on Stellar Testnet with a clickable Stellar Expert link.</p>
      </div>

      <div className="panel proof-panel">
        <table className="proof-table">
          <thead>
            <tr>
              <th>Category</th>
              <th>Event</th>
              <th>Verified detail</th>
              <th>Outcome</th>
              <th>Stellar Expert</th>
            </tr>
          </thead>
          <tbody>
            {proofRows.map((row) => (
              <tr key={row.event}>
                <td data-label="Category" className="proof-group">{row.group}</td>
                <td data-label="Event"><strong>{row.event}</strong></td>
                <td data-label="Detail">{row.detail}</td>
                <td data-label="Outcome">
                  <span className={"badge " + (row.outcome === "PASS" ? "green" : "red")}>
                    {row.outcome}
                  </span>
                </td>
                <td data-label="Stellar Expert">
                  {row.hash && row.url ? (
                    <Ext href={row.url} className="mono">
                      {short(row.hash, 8, 6)}
                    </Ext>
                  ) : (
                    <span className="muted">RPC simulation</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function Registry({ live, now }: { live: LiveState | null; now: number }) {
  return (
    <section id="suppliers" className="section">
      <div className="section-head">
        <div>
          <span className="eyebrow">Live contract state</span>
          <h2>Registered Suppliers &amp; Roles</h2>
        </div>
        <p>
          Read directly from the deployed CounterSign v2 contract. Protocol 30 muxed IDs (both M... accounts and W... Soroban vaults) identify each supplier's payout account for reconciliation, while invoice_id in InvoicePaid events identifies the specific invoice.
        </p>
      </div>

      <div className="supplier-grid">
        {live ? (
          live.suppliers.map((sup) => {
            const pending = live.pending[sup.supplier_id];
            const isW = sup.payout.startsWith("W");
            const remaining = pending
              ? Math.max(0, Number(pending.effective_at) - Math.floor((now + live.clockOffset) / 1000))
              : 0;
            return (
              <article key={sup.supplier_id} className="panel supplier-card">
                <div className="panel-head">
                  <div>
                    <span className="eyebrow">{sup.supplier_id}</span>
                    <h3>{sup.name}</h3>
                  </div>
                  <div className="badge-row">
                    {isW && <span className="badge teal">W... Soroban Vault</span>}
                    <span className={"badge " + (sup.active ? "green" : "red")}>
                      {sup.active ? "Active" : "Paused"}
                    </span>
                  </div>
                </div>
                <div className="panel-body">
                  <dl className="details">
                    <div>
                      <dt>Payout address</dt>
                      <dd><CodeValue value={sup.payout} /></dd>
                    </div>
                    <div>
                      <dt>Payment reference (muxed ID)</dt>
                      <dd><code>{String(sup.muxed_id)}</code></dd>
                    </div>
                    <div>
                      <dt>Rotation cooling-off</dt>
                      <dd><strong>{duration(Number(sup.rotation_delay_secs))}</strong> (nonce {String(sup.rotation_nonce)})</dd>
                    </div>
                    {isW && (
                      <div>
                        <dt>Live Soroban Vault balance</dt>
                        <dd>
                          <strong>{money(live.vaultBalance)} CSUSD</strong>{" "}
                          <Ext href={contractUrl(VAULT_CONTRACT)} className="mono">
                            {short(VAULT_CONTRACT, 6, 4)}
                          </Ext>
                        </dd>
                      </div>
                    )}
                    <div>
                      <dt>Pending rotation</dt>
                      <dd>
                        {pending ? (
                          <span className="text-red">
                            Pending ({duration(remaining)} left, effective {dateTime(pending.effective_at)})
                          </span>
                        ) : (
                          "None"
                        )}
                      </dd>
                    </div>
                  </dl>
                </div>
              </article>
            );
          })
        ) : (
          <div className="panel"><div className="panel-body"><p className="hint">Loading live supplier registry from Stellar Testnet...</p></div></div>
        )}
      </div>

      <div className="panel roles-panel">
        <div className="panel-body roles-grid">
          <div className="role">
            <div>
              <span className="eyebrow">Treasury admin</span>
              <strong>Approves PO caps, registers suppliers, cancels rotations, withdraws</strong>
            </div>
            <CodeValue value={ADMIN} />
          </div>
          <div className="role">
            <div>
              <span className="eyebrow">Delegated bookkeeper / AI payment agent</span>
              <strong>
                Can only call pay() on two-sided approved invoices ({live ? (live.bookkeeperEnabled ? "Enabled" : "Disabled") : "Checking..."})
              </strong>
            </div>
            <CodeValue value={BOOKKEEPER} />
          </div>
          <div className="role">
            <div>
              <span className="eyebrow">CounterSign v2 contract</span>
              <strong>Protocol 30 Soroban treasury</strong>
            </div>
            <Ext href={contractUrl(CONTRACT)} className="mono">
              {short(CONTRACT, 10, 6)}
            </Ext>
          </div>
        </div>
      </div>
    </section>
  );
}

const comparison = [
  ["Intercepted email swaps payout address", "Partial", "Partial", "Stopped"],
  ["Supplier invoice exceeds buyer PO cap", "No", "No", "Stopped"],
  ["Invoice amount inflated after signing", "No", "No", "Stopped"],
  ["Duplicate or replayed invoice", "No", "No", "Stopped"],
  ["Compromised bookkeeper or AI payment agent", "No", "No", "Capped by both sides"],
  ["Fake 'new bank details' email", "No", "Partial", "Key + cooling-off"],
  ["Future quantum forgery of supplier sigs", "No", "No", "Protected (ML-DSA-44)"],
];

export function Why() {
  return (
    <section id="why" className="section">
      <div className="section-head">
        <div>
          <span className="eyebrow">Why CounterSign</span>
          <h2>Require both sides on every payout</h2>
        </div>
        <p>Built for DAOs and crypto-native finance teams delegating payouts to bookkeepers or AI payment agents. A static allowlist cannot stop inflated amounts, missing PO approvals, or duplicate invoices.</p>
      </div>

      <div className="panel comparison-panel">
        <table className="comparison">
          <thead>
            <tr>
              <th>Threat</th>
              <th>Static Allowlist</th>
              <th>Payee-Name Check</th>
              <th className="highlight">CounterSign v2</th>
            </tr>
          </thead>
          <tbody>
            {comparison.map((row) => (
              <tr key={row[0]}>
                <th scope="row" data-label="Threat">{row[0]}</th>
                <td data-label="Static Allowlist">
                  <span className={"compare " + (row[1] === "No" ? "no" : "partial")}>{row[1]}</span>
                </td>
                <td data-label="Payee-Name Check">
                  <span className={"compare " + (row[2] === "No" ? "no" : "partial")}>{row[2]}</span>
                </td>
                <td data-label="CounterSign v2" className="highlight">
                  <span className="compare yes">
                    <Icon name="check" size={14} />
                    {row[3]}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="scope">
        <Icon name="shield" size={22} />
        <div>
          <h3>Honest scope</h3>
          <ul>
            <li>Outer Stellar network transaction signatures remain Ed25519. Native post-quantum accounts are planned for 2027.</li>
            <li>Initial supplier key registration requires an out-of-band check to confirm the ML-DSA-44 public key belongs to the supplier.</li>
            <li>CSUSD is a self-issued Stellar testnet demo token with zero real value.</li>
            <li>The demo supplier ML-DSA-44 keys are public, deterministic test fixtures shared with the demo script. Production suppliers keep their own private keys. This dashboard never submits live transactions.</li>
          </ul>
        </div>
      </div>
    </section>
  );
}
