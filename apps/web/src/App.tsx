import { useCallback, useEffect, useRef, useState } from "react";
import { CONTRACT, contractUrl, evidence, loadLive, money, short, type LiveState } from "./chain";
import { BatchVerifier } from "./BatchVerifier";
import { BrowserLab } from "./BrowserLab";
import { Simulator } from "./Simulator";
import { ProofLedger, Registry, Why, proofRows } from "./Sections";
import { Ext, Icon, message } from "./ui";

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
    const poll = window.setInterval(() => {
      if (!document.hidden) void refresh();
    }, 30000);
    const clock = window.setInterval(() => setNow(Date.now()), 1000);
    return () => {
      window.clearInterval(poll);
      window.clearInterval(clock);
    };
  }, [refresh]);

  const txCount = proofRows.filter((r) => r.hash).length;
  const cpuM = evidence.metrics?.mlDsa44Pay?.cpuInstructions
    ? (evidence.metrics.mlDsa44Pay.cpuInstructions / 1_000_000).toFixed(2) + "M"
    : "3.21M";

  return (
    <>
      <header className="topbar">
        <div className="container nav">
          <a href="#top" className="brand">
            <span className="brand-mark">
              <Icon name="shield" size={20} />
            </span>
            CounterSign
          </a>
          <nav aria-label="Main navigation">
            <a href="#simulator">Simulator</a>
            <a href="#batch">Batch verify</a>
            <a href="#proof">Proof ledger</a>
            <a href="#suppliers">Suppliers</a>
            <a href="#browser-signing">Key lab</a>
            <a href="#why">Why</a>
          </nav>
          <span className={"network " + (error ? "offline" : "")}>
            <i />
            {error ? "RPC unavailable" : live ? "Stellar Testnet" : "Connecting"}
          </span>
        </div>
      </header>

      <main id="top" className="container">
        <section className="hero">
          <div className="hero-copy">
            <div className="hero-kicker">
              <span>STELLAR PROTOCOL {live?.protocol ?? "30"}</span>
              <span>POST-QUANTUM ML-DSA-44</span>
              <span>TWO-SIDED TREASURY</span>
            </div>
            <h1>
              Treasury payments that require both sides: your on-chain approval cap and your supplier's post-quantum signature.
            </h1>
            <p>
              Stop redirected supplier payments, inflated invoices, and runaway payment agents on Stellar Testnet using CSUSD (test dollars).
            </p>
          </div>
          <div className="hero-side">
            <span className="badge green">
              <Icon name="lock" size={13} />
              No wallet needed
            </span>
            <a className="button primary" href="#simulator">
              Try live attack simulator <Icon name="arrow" size={16} />
            </a>
          </div>
        </section>

        {error && (
          <div className="connection-error" role="alert">
            <div>
              <strong>
                {live
                  ? "Live refresh failed. Showing last loaded Stellar Testnet state."
                  : "Could not reach Stellar Testnet RPC."}
              </strong>
              <p>{error}</p>
            </div>
            <button className="button" onClick={() => void refresh()}>
              Retry
            </button>
          </div>
        )}

        <section className="telemetry-strip" aria-label="Live treasury telemetry">
          <div className="tele-item dark">
            <span>Treasury balance</span>
            <strong>
              {live ? (
                <>
                  {money(live.balance)} <small>CSUSD (test dollars)</small>
                </>
              ) : error ? (
                "Unavailable"
              ) : (
                "Loading..."
              )}
            </strong>
          </div>
          <div className="tele-item">
            <span>Registered suppliers</span>
            <strong>{live ? live.suppliers.length : error ? "Unavailable" : "..."}</strong>
          </div>
          <div className="tele-item">
            <span>ML-DSA-44 pay cost</span>
            <strong>
              {cpuM} <small>CPU (3.2%)</small>
            </strong>
          </div>
          <div className="tele-item">
            <span>Verified proofs</span>
            <strong>
              <a href="#proof">{txCount} testnet txs</a>
            </strong>
          </div>
          <div className="tele-item tele-contract">
            <span>Contract (Protocol 30)</span>
            <div className="tele-actions">
              <Ext href={contractUrl(CONTRACT)} className="mono">
                {short(CONTRACT, 7, 5)}
              </Ext>
              <button
                type="button"
                className="chip"
                disabled={refreshing}
                onClick={() => void refresh()}
              >
                {refreshing ? "Refreshing..." : "Refresh"}
              </button>
            </div>
          </div>
        </section>

        <Simulator live={live} />
        <BatchVerifier live={live} />
        <ProofLedger />
        <Registry live={live} now={now} />
        {live && <BrowserLab live={live} />}
        <Why />
      </main>

      <footer className="footer">
        <div className="container footer-inner">
          <span>
            CounterSign v2 on Stellar Testnet (Protocol 30, CAP-87 ML-DSA-44 + M.../W... muxed payouts).
          </span>
          <Ext href={contractUrl(CONTRACT)} className="mono">
            Contract {short(CONTRACT, 10, 6)}
          </Ext>
        </div>
      </footer>
    </>
  );
}
