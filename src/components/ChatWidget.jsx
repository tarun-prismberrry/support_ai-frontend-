"use client";

import { useEffect, useRef, useState } from "react";
import { apiRequest, streamChatJob } from "../lib/api";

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
  onTrace,
  onSseEvent,
  onOpenTicket = null,
  onUseDraft = null,
}) {
  const [threadId, setThreadId] = useState("");
  const [message, setMessage] = useState("");
  const [messages, setMessages] = useState([]);
  const [activeJob, setActiveJob] = useState(null);
  const [lastSeq, setLastSeq] = useState(0);
  const [liveStep, setLiveStep] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState("");
  const abortRef = useRef(null);

  useEffect(() => {
    return () => abortRef.current?.abort();
  }, []);

  async function startStream(streamUrl, resumeSeq = 0) {
    if (abortRef.current) abortRef.current.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setStreaming(true);
    setLiveStep("Waiting for orchestrator worker...");
    setError("");

    let assistantBuffer = "";

    try {
      await streamChatJob({
        streamUrl,
        token,
        lastSeq: resumeSeq,
        signal: controller.signal,
        onTrace,
        onEvent: (evt) => {
          if (onSseEvent) onSseEvent({ jobId: activeJob?.job_id || streamUrl, ...evt });
          if (typeof evt.id === "number") {
            setLastSeq((prev) => Math.max(prev, evt.id));
          }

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
          } else if (evt.event === "hitl_required") {
            setLiveStep("Paused for Org Admin HITL Approval");
            setMessages((prev) => [
              ...prev,
              {
                role: "system",
                content: `Refund approval requested ($${evt.data?.amount || "?"} on invoice ${evt.data?.invoice_id || "?"}). Waiting for Org Admin sign-off.`,
              },
            ]);
          } else if (evt.event === "error") {
            setLiveStep("");
            setError(`${evt.data?.code || "INTERNAL_ERROR"}: ${evt.data?.message || "Failed"}`);
          }
        },
      });
    } catch (err) {
      if (err.name !== "AbortError") {
        setError(`${err.code || "ERR"}: ${err.message}`);
      }
    } finally {
      setStreaming(false);
    }
  }

  async function sendPrompt(text) {
    if (!text.trim()) return;
    setError("");
    const prompt = text.trim();
    setMessages((prev) => [...prev, { role: "user", content: prompt }]);
    setMessage("");

    try {
      const job = await apiRequest("/api/v1/chat", {
        method: "POST",
        token,
        onTrace,
        body: {
          message: prompt,
          thread_id: threadId || null,
          ticket_id: boundTicketId || null,
        },
      });

      setActiveJob(job);
      setThreadId(job.thread_id);
      setLastSeq(0);
      await startStream(job.stream_url, 0);
    } catch (err) {
      setError(`${err.code || "ERR"}: ${err.message}`);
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
              onClick={() => startStream(activeJob.stream_url, lastSeq)}
            >
              Replay (seq {lastSeq})
            </button>
          )}
        </div>
      </div>

      {activeJob && (
        <div className="job-strip">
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
          onChange={(e) => setMessage(e.target.value)}
          placeholder={
            mode === "copilot"
              ? "Ask Copilot privately (not sent to customer)..."
              : `Message ${brandName} Support AI...`
          }
        />
        <button type="submit" className="btn btn-primary" disabled={!token}>
          Send
        </button>
      </form>
    </div>
  );
}
