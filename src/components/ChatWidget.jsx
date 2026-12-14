"use client";

import { useEffect, useRef, useState } from "react";
import { apiRequest, streamChatJob } from "../lib/api";
import {
  buildApproveRefundBody,
  buildChatRequestBody,
  buildRejectRefundBody,
  formatUserSafeError,
  parseHitlRequiredEvent,
} from "../lib/supportHelpers";

const CUSTOMER_SUGGESTIONS = [
  "What is your refund policy for Enterprise Cloud Suite?",
  "I was double-charged on my latest invoice, please help.",
  "Why is my API Gateway Pro returning 502 errors?",
];

const COPILOT_SUGGESTIONS = [
  "Summarize this customer ticket and suggest next steps.",
  "Search internal_staff KB for refund exception rules.",
  "Draft a polite customer-facing response.",
];

export default function ChatWidget({
  token,
  brandName,
  mode = "customer",
  boundTicketId = "",
  canApproveHitl = false,
  onTrace,
  onSseEvent,
  onOpenTicket = null,
  onUseDraft = null,
  onHitlRequired = null,
  onHitlResolved = null,
}) {
  const [threadId, setThreadId] = useState("");
  const [message, setMessage] = useState("");
  const [messages, setMessages] = useState([]);
  const [activeJob, setActiveJob] = useState(null);
  const [lastSeq, setLastSeq] = useState(0);
  const [liveStep, setLiveStep] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState("");
  const [pendingHitl, setPendingHitl] = useState(null);
  const [rejectReason, setRejectReason] = useState("Rejected by Org Admin");
  const [hitlSubmitting, setHitlSubmitting] = useState(false);

  const abortRef = useRef(null);
  const streamSessionRef = useRef(0);
  const seenSeqRef = useRef(new Set());
  const conversationsRef = useRef(new Map());
  const activeKeyRef = useRef(`${mode}:${boundTicketId || "__general__"}`);
  const stateSnapshotRef = useRef({
    threadId: "",
    messages: [],
    activeJob: null,
    lastSeq: 0,
    pendingHitl: null,
  });

  stateSnapshotRef.current = { threadId, messages, activeJob, lastSeq, pendingHitl };

  useEffect(() => {
    const nextKey = `${mode}:${boundTicketId || "__general__"}`;
    const prevKey = activeKeyRef.current;
    if (prevKey !== nextKey) {
      conversationsRef.current.set(prevKey, stateSnapshotRef.current);
      abortRef.current?.abort();
      streamSessionRef.current += 1;
      seenSeqRef.current = new Set();
      activeKeyRef.current = nextKey;

      const restored = conversationsRef.current.get(nextKey);
      if (restored) {
        setThreadId(restored.threadId || "");
        setMessages(restored.messages || []);
        setActiveJob(restored.activeJob || null);
        setLastSeq(restored.lastSeq || 0);
        setPendingHitl(restored.pendingHitl || null);
      } else {
        setThreadId("");
        setMessages([]);
        setActiveJob(null);
        setLastSeq(0);
        setPendingHitl(null);
      }
      setLiveStep("");
      setError("");
      setStreaming(false);
      setSubmitting(false);
    }
  }, [mode, boundTicketId]);

  useEffect(() => {
    return () => {
      streamSessionRef.current += 1;
      abortRef.current?.abort();
    };
  }, []);

  async function startStream(jobOrUrl, resumeSeq = 0, reconnectAttempt = 0) {
    const streamUrl = typeof jobOrUrl === "string" ? jobOrUrl : jobOrUrl?.stream_url;
    const jobId = typeof jobOrUrl === "string" ? activeJob?.job_id || streamUrl : jobOrUrl?.job_id;
    const jobMeta = typeof jobOrUrl === "string" ? activeJob : jobOrUrl;
    if (!streamUrl) return;

    if (abortRef.current) abortRef.current.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const sessionId = ++streamSessionRef.current;

    setStreaming(true);
    setLiveStep(reconnectAttempt > 0 ? "Reconnecting SSE stream..." : "Waiting for orchestrator worker...");
    setError("");

    let assistantBuffer = "";
    let currentSeq = resumeSeq;
    let reachedTerminalOrPause = false;

    try {
      await streamChatJob({
        streamUrl,
        token,
        lastSeq: resumeSeq,
        signal: controller.signal,
        onTrace,
        onEvent: (evt) => {
          if (streamSessionRef.current !== sessionId) return;
          if (typeof evt.id === "number") {
            if (seenSeqRef.current.has(evt.id)) return;
            seenSeqRef.current.add(evt.id);
            currentSeq = Math.max(currentSeq, evt.id);
            setLastSeq((prev) => Math.max(prev, evt.id));
          }
          if (onSseEvent) onSseEvent({ jobId: jobId || streamUrl, ...evt });

          if (evt.event === "status") {
            setLiveStep(`Step: ${evt.data?.step || "processing"}`);
          } else if (evt.event === "tool_call") {
            setLiveStep(`Tool: ${evt.data?.tool || "running"} (${evt.data?.status || ""})`);
          } else if (evt.event === "token" && evt.data?.text) {
            setLiveStep("");
            assistantBuffer += evt.data.text;
            const snapshot = assistantBuffer;
            setMessages((prev) => {
              const last = prev[prev.length - 1];
              if (last?.role === "assistant" && last.streaming) {
                return [...prev.slice(0, -1), { ...last, content: snapshot }];
              }
              return [...prev, { role: "assistant", content: snapshot, streaming: true }];
            });
          } else if (evt.event === "done") {
            reachedTerminalOrPause = true;
            setLiveStep("");
            const finalText = evt.data?.reply || assistantBuffer || "(Completed)";
            const escalatedId = evt.data?.escalated_ticket_id || null;
            setMessages((prev) => {
              const last = prev[prev.length - 1];
              if (last?.role === "assistant" && last.streaming) {
                return [
                  ...prev.slice(0, -1),
                  { role: "assistant", content: finalText, escalatedId, streaming: false },
                ];
              }
              return [
                ...prev,
                { role: "assistant", content: finalText, escalatedId, streaming: false },
              ];
            });
            if (pendingHitl) {
              const key =
                pendingHitl.execution_id ||
                pendingHitl.job_id ||
                `${pendingHitl.invoice_id}:${pendingHitl.amount}`;
              setPendingHitl((prev) => (prev ? { ...prev, status: "completed" } : null));
              if (onHitlResolved) onHitlResolved(key, "completed");
            }
          } else if (evt.event === "hitl_required") {
            reachedTerminalOrPause = true;
            setLiveStep("Paused for Org Admin HITL Approval");
            const parsed = parseHitlRequiredEvent(evt.data, jobMeta, boundTicketId);
            if (!parsed.valid) {
              setError(`VALIDATION_ERROR: ${parsed.error}`);
              return;
            }
            setPendingHitl(parsed.pending);
            if (onHitlRequired) onHitlRequired(parsed.pending);
            setMessages((prev) => [
              ...prev,
              {
                role: "system",
                content: `Refund approval requested ($${parsed.pending.amount} on invoice ${parsed.pending.invoice_id}). Waiting for Org Admin sign-off.`,
              },
            ]);
          } else if (evt.event === "error") {
            reachedTerminalOrPause = true;
            setLiveStep("");
            setError(`${evt.data?.code || "INTERNAL_ERROR"}: ${evt.data?.message || "Failed"}`);
          }
        },
      });

      if (
        streamSessionRef.current === sessionId &&
        !reachedTerminalOrPause &&
        !controller.signal.aborted &&
        reconnectAttempt < 2
      ) {
        await startStream(jobOrUrl, currentSeq, reconnectAttempt + 1);
      }
    } catch (err) {
      if (streamSessionRef.current !== sessionId) return;
      if (err.name !== "AbortError") {
        if (err.status !== 401 && err.status !== 403 && err.status !== 404 && reconnectAttempt < 2) {
          await startStream(jobOrUrl, currentSeq, reconnectAttempt + 1);
          return;
        }
        setError(formatUserSafeError(err));
      }
    } finally {
      if (streamSessionRef.current === sessionId) {
        setStreaming(false);
      }
    }
  }

  async function sendPrompt(text) {
    const prompt = text.trim();
    if (!prompt || !token || submitting || streaming) return;
    setError("");
    setSubmitting(true);
    setMessage("");
    setMessages((prev) => [...prev, { role: "user", content: prompt }]);

    try {
      const body = buildChatRequestBody({
        message: prompt,
        mode,
        threadId,
        boundTicketId,
      });
      const job = await apiRequest("/api/v1/chat", {
        method: "POST",
        token,
        onTrace,
        body,
      });

      seenSeqRef.current = new Set();
      setActiveJob(job);
      setThreadId(job.thread_id);
      setLastSeq(0);
      setSubmitting(false);
      await startStream(job, 0, 0);
    } catch (err) {
      setMessage(prompt);
      setMessages((prev) => prev.slice(0, -1));
      setError(formatUserSafeError(err));
      setSubmitting(false);
    }
  }

  async function handleHitlDecision(decision) {
    if (!pendingHitl || hitlSubmitting) return;
    setHitlSubmitting(true);
    setError("");
    try {
      if (decision === "approved") {
        await apiRequest(`/api/v1/invoices/${pendingHitl.invoice_id}/approve-refund`, {
          method: "POST",
          token,
          onTrace,
          body: buildApproveRefundBody(pendingHitl),
        });
      } else {
        await apiRequest(`/api/v1/invoices/${pendingHitl.invoice_id}/reject-refund`, {
          method: "POST",
          token,
          onTrace,
          body: buildRejectRefundBody(pendingHitl, rejectReason),
        });
      }
      const key =
        pendingHitl.execution_id ||
        pendingHitl.job_id ||
        `${pendingHitl.invoice_id}:${pendingHitl.amount}`;
      setPendingHitl((prev) => (prev ? { ...prev, status: decision } : null));
      if (onHitlResolved) onHitlResolved(key, decision);
      if (activeJob?.stream_url && !streaming) {
        await startStream(activeJob, lastSeq, 0);
      }
    } catch (err) {
      setError(formatUserSafeError(err));
    } finally {
      setHitlSubmitting(false);
    }
  }

  const suggestions = mode === "copilot" ? COPILOT_SUGGESTIONS : CUSTOMER_SUGGESTIONS;

  return (
    <div className="chat-widget">
      <div className="widget-header">
        <div>
          <div className="widget-title">
            {mode === "copilot" ? "AI Agent Copilot (Private)" : `${brandName} AI Assistant`}
          </div>
          <div className="widget-sub">
            {mode === "copilot"
              ? "Stored in orchestrator.session_messages · Hidden from customer"
              : "Answers via RAG & MCP · Escalates to Support Ticket only if unresolved"}
          </div>
        </div>
        <div className="btn-row">
          {streaming && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => abortRef.current?.abort()}
            >
              Pause SSE
            </button>
          )}
          {activeJob && !streaming && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => startStream(activeJob, lastSeq, 0)}
            >
              Replay (seq {lastSeq})
            </button>
          )}
        </div>
      </div>

      {activeJob && (
        <div className="job-strip">
          <span>
            <code>mode: {mode}</code>
          </span>
          <span>
            <code>thread: {threadId.slice(0, 8)}</code>
          </span>
          <span>
            <code>job: {activeJob.job_id.slice(0, 8)}</code>
          </span>
          {liveStep && <span className="pill pill-blue">{liveStep}</span>}
        </div>
      )}

      <div className="chat-messages">
        {messages.length === 0 && (
          <div className="empty-chat">
            <p className="muted">
              {mode === "copilot"
                ? "Ask the AI Copilot about this ticket, internal KB policies, or draft a reply:"
                : `Hi! Welcome to ${brandName} Support. Ask a question or pick a prompt below:`}
            </p>
            <div className="suggestion-list">
              {suggestions.map((s) => (
                <button
                  key={s}
                  type="button"
                  className="chip-btn"
                  disabled={!token || submitting || streaming}
                  onClick={() => sendPrompt(s)}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((m, idx) => (
          <div key={idx} className={`bubble bubble-${m.role}`}>
            <div className="bubble-meta">
              {m.role === "user"
                ? "You"
                : m.role === "system"
                  ? "System / HITL"
                  : mode === "copilot"
                    ? "Copilot AI"
                    : `${brandName} AI`}
            </div>
            <div className="bubble-text">{m.content}</div>
            {m.escalatedId && onOpenTicket && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                style={{ marginTop: 8 }}
                onClick={() => onOpenTicket(m.escalatedId)}
              >
                Ticket Escalated ({m.escalatedId.slice(0, 8)}...) → Open Ticket
              </button>
            )}
            {mode === "copilot" && m.role === "assistant" && !m.streaming && onUseDraft && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                style={{ marginTop: 8 }}
                onClick={() => onUseDraft(m.content)}
              >
                Copy Draft to Customer Reply
              </button>
            )}
          </div>
        ))}
      </div>

      {pendingHitl && pendingHitl.status === "pending" && (
        <div className="notes-box" style={{ marginBottom: 8 }}>
          <h4>Pending HITL Refund Approval</h4>
          <div className="muted" style={{ fontSize: "0.85em", marginBottom: 6 }}>
            Invoice: <code>{pendingHitl.invoice_id}</code> · Amount: <strong>${pendingHitl.amount}</strong>
            {pendingHitl.execution_id && (
              <>
                {" "}
                · Exec: <code>{pendingHitl.execution_id.slice(0, 8)}...</code>
              </>
            )}
          </div>
          {canApproveHitl ? (
            <div className="stack-form">
              <input
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="Rejection reason (min 3 chars)"
                disabled={hitlSubmitting}
              />
              <div className="btn-row">
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={hitlSubmitting}
                  onClick={() => handleHitlDecision("approved")}
                >
                  {hitlSubmitting ? "Submitting..." : "Approve Refund"}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={hitlSubmitting || rejectReason.trim().length < 3}
                  onClick={() => handleHitlDecision("rejected")}
                >
                  Reject Refund
                </button>
              </div>
            </div>
          ) : (
            <p className="muted">Awaiting Org Admin (`refund.approve`) decision in Billing / HITL.</p>
          )}
        </div>
      )}

      {error && <div className="alert-error">{error}</div>}

      <form
        className="chat-composer"
        onSubmit={(e) => {
          e.preventDefault();
          sendPrompt(message);
        }}
      >
        <input
          value={message}
          disabled={!token || submitting || streaming}
          onChange={(e) => setMessage(e.target.value)}
          placeholder={
            mode === "copilot"
              ? "Ask Copilot privately (not sent to customer)..."
              : `Message ${brandName} Support AI...`
          }
        />
        <button
          type="submit"
          className="btn btn-primary"
          disabled={!token || submitting || streaming || !message.trim()}
        >
          {submitting ? "Sending..." : "Send"}
        </button>
      </form>
    </div>
  );
}
