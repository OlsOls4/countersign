import { useCallback, useEffect, useRef, useState } from "react";
import { CONTRACT, TOKEN, contractUrl, evidence, loadLive, money, type LiveState } from "./chain";
import { BrowserLab } from "./BrowserLab";
import { Simulator } from "./Simulator";
import { ProofLedger, Registry, Why, proofRows } from "./Sections";
import { CodeValue, Ext, Icon, message } from "./ui";

export default function App() {
  const [live, setLive] = useState<LiveState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [now, setNow] = useState(Date.now());
  const inFlight = useRef(false);

  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setRefreshing(true);
    try {
      const state = await loadLive();
      setLive(state);
      setError(null);
    } catch (e) {
      setError(message(e));
    } finally {
      inFlight.current = false;
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const poll = window.setInterval(() => { if (!document.hidden) void refresh(); }, 30000);
    const clock = window.setInterval(() => setNow(Date.now()), 1000);
    return () => { window.clearInterval(poll); window.clearInterval(clock); };
  }, [refresh]);

  const pendingCount = live ? Object.values(live.pending).filter(Boolean).length : 0;
  const txCount = proofRows.filter(r => r.hash).length;

  return <>
    <header className="topbar">
      <div className="container nav">
        <a href="#top" className="brand"><span className="brand-mark"><Icon name="shield" size={21}/></span>CounterSign</a>
        <nav aria-label="Main navigation">
          <a href="#simulator">Simulator</a>
          <a href="#browser-signing">Browser signing</a>
          <a href="#proof">Proof ledger</a>
          <a href="#suppliers">Suppliers</a>
          <a href="#why">Why CounterSign</a>
        </nav>
        <span className={"network " + (error ? "offline" : "")}><i/>{error ? "RPC unavailable" : live ? "Stellar Testnet" : "Connecting"}</span>
      </div>
    </header>

    <main id="top" className="container">
      <section className="hero">
        <div>
          <div className="hero-kicker"><span>PROTOCOL {live?.protocol ?? "30"}</span><span>ML-DSA-44</span><span>SUPPLIER PAYMENT PROTECTION</span></div>
          <h1>Your supplier emailed new payment details.<br/><span>Change one character and the payment stops.</span></h1>
          <p>CounterSign is a supplier payment treasury that verifies every invoice against the supplier's post-quantum signature before releasing funds.</p>
        </div>
        <div className="hero-side">
          <span className="badge green"><Icon name="lock" size={13}/>No wallet needed</span>
          <p>Try a genuine invoice, then change its details. Every verdict comes from the deployed Stellar Testnet contract.</p>
          <a className="button primary" href="#simulator">Try the live simulator <Icon name="arrow" size={16}/></a>
        </div>
      </section>

      {error && <div className="connection-error" role="alert"><div><strong>{live ? "Live refresh failed. Showing the last successfully loaded state." : "Could not load live Stellar Testnet state."}</strong><p>{error}</p></div><button className="button" onClick={() => void refresh()}>Retry</button></div>}

      <section className="overview" aria-label="Live treasury overview">
        <div className="stat primary-stat">
          <span>Treasury balance</span>
          <strong>{live ? <>{money(live.balance)} <small>CSUSD</small></> : <span className="skeleton">Loading...</span>}</strong>
          <p>{live ? live.balance === live.sacBalance ? "Matches direct CSUSD token balance" : "CSUSD token balance: " + money(live.sacBalance) : "Reading Stellar Testnet"}</p>
        </div>
        <div className="stat"><span>Registered suppliers</span><strong>{live ? live.suppliers.length : "..."}</strong><p>{live ? live.suppliers.filter(s => s.active).length + " active / ML-DSA-44 keys" : "Reading registry"}</p></div>
        <div className="stat"><span>Pending rotations</span><strong>{live ? pendingCount : "..."}</strong><p>{live ? live.invoices.filter(i => i.paid).length + " recorded demo invoices paid" : "Reading rotations"}</p></div>
        <div className="stat"><span>Verified payment cost</span><strong>{(evidence.metrics.mlDsa44Pay.cpuInstructions / 1e6).toFixed(2)}<small>M CPU</small></strong><p>{Number(evidence.metrics.mlDsa44Pay.feeChargedXlm).toFixed(4)} XLM charged / {txCount} recorded transactions</p></div>
      </section>
      <div className="chain-strip">
        <div><span>CounterSign</span><CodeValue value={CONTRACT}/><Ext href={contractUrl(CONTRACT)}>Explorer</Ext></div>
        <div><span>CSUSD SAC</span><CodeValue value={TOKEN}/><Ext href={contractUrl(TOKEN)}>Explorer</Ext></div>
        <div className="refresh"><span>{live ? "Ledger " + live.ledger.toLocaleString("en-GB") : "Connecting to RPC"}</span><button className="text-btn" onClick={() => void refresh()} disabled={refreshing}><Icon name="refresh" size={14}/>{refreshing ? "Refreshing" : "Refresh"}</button></div>
      </div>

      <section id="simulator" className="section simulator-section">
        <div className="section-head">
          <div><span className="eyebrow">Interactive judge mode</span><h2>Redirected Invoice Attack Simulator</h2></div>
          <p>Choose a scenario or edit the invoice yourself. The contract checks the supplier signature, registered payout, expiry, and previous payments.</p>
        </div>
        {live ? <Simulator live={live}/> : <div className="panel panel-body initial-loading"><span className="spinner"/>{error ? "The simulator will start when the connection is restored." : "Loading live treasury and preparing the first signature..."}</div>}
      </section>

      {live && <BrowserLab live={live}/>}
      <ProofLedger/>
      <Registry live={live} now={now + (live?.clockOffset ?? 0)}/>
      <Why/>
    </main>
    <footer><div className="container footer-inner"><a href="#top" className="brand"><span className="brand-mark"><Icon name="shield" size={18}/></span>CounterSign</a><span>Open source under the MIT License. Built for Stellar Hacks: Full Orbit.</span><Ext href={contractUrl(CONTRACT)}>View treasury contract</Ext></div></footer>
  </>;
}
