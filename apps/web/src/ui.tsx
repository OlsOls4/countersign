import { useState, type ReactNode } from "react";
import { short } from "./chain";

export function Icon({ name, size = 18 }: { name: "shield" | "check" | "x" | "external" | "refresh" | "copy" | "arrow" | "lock" | "key" | "clock"; size?: number }) {
  const paths: Record<string, ReactNode> = {
    shield: <><path d="M12 3l8 3.5V12c0 4.8-3.4 8-8 9.5-4.6-1.5-8-4.7-8-9.5V6.5L12 3z"/><path d="M8.5 12l2.4 2.4 4.8-5"/></>,
    check: <path d="M5 12.5l4.5 4.5L19 7.5"/>,
    x: <path d="M6 6l12 12M18 6L6 18"/>,
    external: <><path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v5a1 1 0 01-1 1H5a1 1 0 01-1-1V7a1 1 0 011-1h5"/></>,
    refresh: <><path d="M20 7v5h-5"/><path d="M19 12a7 7 0 10-2 5.2"/></>,
    copy: <><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 00-1-1H5a1 1 0 00-1 1v10a1 1 0 001 1h3"/></>,
    arrow: <path d="M5 12h14M13 6l6 6-6 6"/>,
    lock: <><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 018 0v3"/></>,
    key: <><circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M16 7l3 3M14 9l2 2"/></>,
    clock: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

export function Copy({ value, label = "Copy" }: { value: string; label?: string }) {
  const [done, setDone] = useState(false);
  return <button type="button" className="icon-btn" title={label} aria-label={label} onClick={async () => {
    try {
      await navigator.clipboard.writeText(value);
      setDone(true);
      window.setTimeout(() => setDone(false), 1400);
    } catch {
      window.prompt("Copy this value", value);
    }
  }}><Icon name={done ? "check" : "copy"} size={14}/></button>;
}

export function Ext({ href, children, className = "" }: { href: string; children: ReactNode; className?: string }) {
  return <a className={"ext " + className} href={href} target="_blank" rel="noreferrer">{children}<Icon name="external" size={12}/></a>;
}

export function CodeValue({ value, full = false }: { value: string; full?: boolean }) {
  return <span className="code-value"><code title={value}>{full ? value : short(value)}</code><Copy value={value}/></span>;
}

export function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function Hex({ bytes, label }: { bytes: Uint8Array; label: string }) {
  const [full, setFull] = useState(false);
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
  return <div className="hex-block">
    <div className="hex-head"><span>{label}</span><span className="hex-actions">{bytes.length.toLocaleString("en-GB")} bytes<Copy value={hex} label={"Copy " + label}/></span></div>
    <code className="hex">{full ? hex : hex.slice(0, 128) + (hex.length > 128 ? "..." : "")}</code>
    {hex.length > 128 && <button type="button" className="text-btn" onClick={() => setFull(!full)}>{full ? "Show less" : "Show full payload"}</button>}
  </div>;
}
