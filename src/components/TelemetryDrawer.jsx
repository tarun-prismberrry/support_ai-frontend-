"use client";

import { useState } from "react";
import { buildTraceCurl } from "../lib/supportHelpers";
import CopyBadge from "./CopyBadge";

export default function TelemetryDrawer({ traces, sseEvents, user = null, onClear }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState("api");
  const [errorsOnly, setErrorsOnly] = useState(false);
  const [pathFilter, setPathFilter] = useState("");
  const [sseTypeFilter, setSseTypeFilter] = useState("all");
  const [copiedId, setCopiedId] = useState("");

  const errorCount = traces.filter((t) => Number(t.status) >= 400 || Number(t.status) === 0).length;
  const normalizedFilter = pathFilter.trim().toLowerCase();
  const visibleTraces = traces.filter((t) => {
    if (errorsOnly && !(Number(t.status) >= 400 || Number(t.status) === 0)) return false;
    if (normalizedFilter) {
      const hay = `${t.method} ${t.path} ${t.code}`.toLowerCase();
      if (!hay.includes(normalizedFilter)) return false;
    }
    return true;
  });

  const visibleSse = sseEvents.filter((e) => {
    if (sseTypeFilter === "all") return true;
    return String(e.event || "").toLowerCase() === sseTypeFilter;
  });

  async function copyText(key, text) {
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        setCopiedId(key);
        setTimeout(() => setCopiedId(""), 1400);
      }
    } catch {
      // Clipboard blocked
    }
  }

  const apiBase =
    process.env.NEXT_PUBLIC_API_BASE_URL ||
    (typeof window !== "undefined" ? window.location.origin : "http://localhost:3000");

  return (
    <section className="telemetry-drawer">
      <div className="telemetry-bar">
        <div className="btn-row">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setOpen((o) => !o)}
          >
            {open ? "▼" : "▲"} Live Backend Inspector ({traces.length} API · {sseEvents.length} SSE)
          </button>
          {errorCount > 0 && (
            <span className="pill pill-red">{errorCount} errors</span>
          )}
          {open && (
            <>
              <button
                type="button"
                className={`btn btn-sm ${tab === "api" ? "btn-primary" : "btn-ghost"}`}
                onClick={() => setTab("api")}
              >
                REST API Calls
              </button>
              <button
                type="button"
                className={`btn btn-sm ${tab === "sse" ? "btn-primary" : "btn-ghost"}`}
                onClick={() => setTab("sse")}
              >
                Raw SSE Frames
              </button>
              <button
                type="button"
                className={`btn btn-sm ${tab === "session" ? "btn-primary" : "btn-ghost"}`}
                onClick={() => setTab("session")}
              >
                Auth / Session Context
              </button>
            </>
          )}
        </div>
        {open && (
          <div className="btn-row">
            {tab === "api" && (
              <>
                <label className="telemetry-check">
                  <input
                    type="checkbox"
                    checked={errorsOnly}
                    onChange={(e) => setErrorsOnly(e.target.checked)}
                  />
                  Errors only
                </label>
                <input
                  className="telemetry-filter-input"
                  value={pathFilter}
                  onChange={(e) => setPathFilter(e.target.value)}
                  placeholder="Filter path or code..."
                />
              </>
            )}
            {tab === "sse" && (
              <select
                className="telemetry-filter-input"
                value={sseTypeFilter}
                onChange={(e) => setSseTypeFilter(e.target.value)}
              >
                <option value="all">All events</option>
                <option value="error">error</option>
                <option value="hitl_required">hitl_required</option>
                <option value="token">token</option>
                <option value="done">done</option>
              </select>
            )}
            <button type="button" className="btn btn-ghost btn-sm" onClick={onClear}>
              Clear Log
            </button>
          </div>
        )}
      </div>

      {open && (
        <div className="telemetry-body">
          {tab === "api" && (
            visibleTraces.length === 0 ? (
              <p className="muted">
                {traces.length === 0
                  ? "Interact with the UI to inspect live HTTP calls to FastAPI."
                  : "No traces match the current filter."}
              </p>
            ) : (
              visibleTraces.slice(0, 40).map((t) => {
                const payload = { request: t.requestBody, response: t.responsePreview };
                return (
                  <details key={t.id} className="trace-row">
                    <summary>
                      <span className={`pill ${t.status > 0 && t.status < 400 ? "pill-green" : "pill-red"}`}>
                        {t.status} {t.code}
                      </span>{" "}
                      <strong>{t.method}</strong> <code>{t.path}</code>{" "}
                      <span className="muted">
                        ({t.elapsedMs}ms · {t.ts})
                      </span>
                    </summary>
                    <div className="btn-row" style={{ marginTop: 4 }}>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => copyText(`json:${t.id}`, JSON.stringify(payload, null, 2))}
                      >
                        {copiedId === `json:${t.id}` ? "Copied JSON" : "Copy JSON"}
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => copyText(`curl:${t.id}`, buildTraceCurl(t, apiBase))}
                      >
                        {copiedId === `curl:${t.id}` ? "Copied cURL" : "Copy cURL"}
                      </button>
                    </div>
                    <pre className="code-block">{JSON.stringify(payload, null, 2)}</pre>
                  </details>
                );
              })
            )
          )}

          {tab === "sse" && (
            visibleSse.length === 0 ? (
              <p className="muted">
                No SSE frames yet. Start a chat via <code>POST /api/v1/chat</code> to watch{" "}
                <code>chat:events:&lt;job_id&gt;</code> frames stream here.
              </p>
            ) : (
              visibleSse.slice(0, 50).map((e, i) => {
                const line = `id: ${e.id ?? "-"} | event: ${e.event} | data: ${JSON.stringify(e.data)}`;
                return (
                  <div key={i} className="sse-row">
                    <pre className="code-block" style={{ flex: 1, margin: 0 }}>{line}</pre>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => copyText(`sse:${i}`, JSON.stringify(e, null, 2))}
                    >
                      {copiedId === `sse:${i}` ? "Copied" : "Copy"}
                    </button>
                  </div>
                );
              })
            )
          )}

          {tab === "session" && (
            user ? (
              <div className="session-debug-grid">
                <div className="btn-row">
                  <CopyBadge value={user.user_id || user.id} label="user_id" />
                  <CopyBadge value={user.org_id} label="org_id" />
                  {user.customer_id && <CopyBadge value={user.customer_id} label="customer_id" />}
                </div>
                <pre className="code-block">
                  {JSON.stringify(
                    {
                      email: user.email,
                      full_name: user.full_name,
                      role: user.role,
                      is_available: user.is_available,
                      permissions: user.permissions,
                      authorized_kb_tiers: user.authorized_kb_tiers,
                    },
                    null,
                    2
                  )}
                </pre>
              </div>
            ) : (
              <p className="muted">Not signed in. Sign in with any persona to inspect Backend identity context.</p>
            )
          )}
        </div>
      )}
    </section>
  );
}
