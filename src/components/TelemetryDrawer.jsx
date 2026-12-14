"use client";

import { useState } from "react";

export default function TelemetryDrawer({ traces, sseEvents, onClear }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState("api");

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
            </>
          )}
        </div>
        {open && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClear}>
            Clear Log
          </button>
        )}
      </div>

      {open && (
        <div className="telemetry-body">
          {tab === "api" ? (
            traces.length === 0 ? (
              <p className="muted">Interact with the UI to inspect live HTTP calls to FastAPI.</p>
            ) : (
              traces.slice(0, 25).map((t) => (
                <details key={t.id} className="trace-row">
                  <summary>
                    <span className={`pill ${t.status < 400 ? "pill-green" : "pill-red"}`}>
                      {t.status} {t.code}
                    </span>{" "}
                    <strong>{t.method}</strong> <code>{t.path}</code>{" "}
                    <span className="muted">
                      ({t.elapsedMs}ms · {t.ts})
                    </span>
                  </summary>
                  <pre className="code-block">
                    {JSON.stringify(
                      { request: t.requestBody, response: t.responsePreview },
                      null,
                      2
                    )}
                  </pre>
                </details>
              ))
            )
          ) : sseEvents.length === 0 ? (
            <p className="muted">
              No SSE frames yet. Start a chat via <code>POST /api/v1/chat</code> to watch{" "}
              <code>chat:events:&lt;job_id&gt;</code> frames stream here.
            </p>
          ) : (
            sseEvents.slice(0, 30).map((e, i) => (
              <pre key={i} className="code-block">
                {`id: ${e.id ?? "-"} | event: ${e.event} | data: ${JSON.stringify(e.data)}`}
              </pre>
            ))
          )}
        </div>
      )}
    </section>
  );
}
