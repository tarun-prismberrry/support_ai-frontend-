"use client";

import { useEffect, useRef, useState } from "react";
import {
  apiRequest,
  fetchChatConversations,
  fetchConversationMessages,
  streamChatJob,
} from "../lib/api";
import {
  buildApproveRefundBody,
  buildChatRequestBody,
  buildRejectRefundBody,
  formatUserSafeError,
  parseHitlRequiredEvent,
  redactSecretsInText,
} from "../lib/supportHelpers";
import {
  extractValidatedCustomerDraft,
  formatStatusLabel,
  getStatusTone,
  parseAssistantMessage,
  parseInlineSegments,
} from "../lib/messageFormatter";
import ChatTicketListPanel from "./ChatTicketListPanel";
import CopyBadge from "./CopyBadge";
import {
  buildChatScopeKey,
  mapServerMessagesToUi,
  reconcileServerConversations,
  saveScopedConversation,
  selectScopedThread,
  startNewScopedThread,
} from "../lib/chatStorage";

const CUSTOMER_SUGGESTIONS = [
  "Show all my tickets",
  "What is your refund policy for Enterprise Cloud Suite?",
  "I was double-charged on my latest invoice, please help.",
  "Why is my API Gateway Pro returning 502 errors?",
];

const COPILOT_SUGGESTIONS = [
  "Summarize this customer ticket and suggest next steps.",
  "Search internal_staff KB for refund exception rules.",
  "Draft a polite customer-facing response.",
];

function InlineFormatted({ text }) {
  return parseInlineSegments(text).map((seg, i) => {
    if (seg.type === "bold") return <strong key={i}>{seg.text}</strong>;
    if (seg.type === "code") return <code key={i}>{seg.text}</code>;
    return <span key={i}>{seg.text}</span>;
  });
}

function AssistantMessageContent({
  content,
  structuredResult = null,
  citations = [],
  token = "",
  isStaff = false,
  onTrace = null,
  onOpenTicket = null,
}) {
  const parsed = parseAssistantMessage(content);
  const structuredHandledTypes = new Set([
    "ticket_list",
    "ticket_detail",
    "ticket_count",
    "ticket_summary",
    "page_summary",
    "ticket_export",
  ]);
  const hasRichPanel = Boolean(
    structuredResult && structuredHandledTypes.has(structuredResult.type)
  );
  const effectiveRefs =
    Array.isArray(citations) && citations.length > 0
      ? citations.map((c) => {
          const id = String(c.identifier || c.id || "");
          const kind = String(c.source_type || c.kind || "ticket").toLowerCase();
          return {
            kind,
            id,
            shortId: c.short_id || (id.length > 12 ? id.slice(0, 8) : id),
            summary: c.summary || "",
          };
        })
      : parsed.references;

  if (hasRichPanel && structuredResult.type === "ticket_list") {
    return (
      <div className="ai-structured">
        <ChatTicketListPanel
          initialResult={structuredResult}
          token={token}
          isStaff={isStaff}
          onTrace={onTrace}
          onOpenTicket={onOpenTicket}
        />
      </div>
    );
  }

  return (
    <div className="ai-structured">
      {hasRichPanel && (
        <ChatTicketListPanel
          initialResult={structuredResult}
          token={token}
          isStaff={isStaff}
          onTrace={onTrace}
          onOpenTicket={onOpenTicket}
        />
      )}

      {parsed.intro && (
        <p className="ai-intro">
          <InlineFormatted text={parsed.intro} />
        </p>
      )}

      {!hasRichPanel && parsed.tickets.length > 0 && (
        <div className="ai-ticket-list">
          {parsed.tickets.map((t) => {
            const tone = getStatusTone(t.status);
            const interactive = Boolean(onOpenTicket);
            return interactive ? (
              <button
                key={t.id}
                type="button"
                className="ai-ticket-item ai-ticket-clickable"
                title={`Open ticket ${t.id}`}
                onClick={() => onOpenTicket(t.id)}
              >
                <div className="ai-ticket-top">
                  <span className={`pill pill-${tone}`}>{formatStatusLabel(t.status)}</span>
                  <code className="ai-ticket-id">#{t.shortId}</code>
                  <span className="ai-ticket-open-hint">Open →</span>
                </div>
                <div className="ai-ticket-title">{t.title}</div>
              </button>
            ) : (
              <div key={t.id} className="ai-ticket-item" title={t.id}>
                <div className="ai-ticket-top">
                  <span className={`pill pill-${tone}`}>{formatStatusLabel(t.status)}</span>
                  <code className="ai-ticket-id">#{t.shortId}</code>
                </div>
                <div className="ai-ticket-title">{t.title}</div>
              </div>
            );
          })}
        </div>
      )}

      {parsed.blocks.map((block, idx) => {
        if (block.type === "heading") {
          return (
            <h4 key={idx} className="ai-section-heading">
              <InlineFormatted text={block.text} />
            </h4>
          );
        }
        if (block.type === "code") {
          return (
            <pre key={idx} className="code-block">
              {block.text}
            </pre>
          );
        }
        if (block.type === "ul") {
          return (
            <ul key={idx} className="ai-list">
              {block.items.map((item, j) => (
                <li key={j}>
                  <InlineFormatted text={item} />
                </li>
              ))}
            </ul>
          );
        }
        if (block.type === "ol") {
          return (
            <ol key={idx} className="ai-list">
              {block.items.map((item, j) => (
                <li key={j}>
                  <InlineFormatted text={item} />
                </li>
              ))}
            </ol>
          );
        }
        return (
          <p key={idx} className="ai-para">
            <InlineFormatted text={block.text} />
          </p>
        );
      })}

      {effectiveRefs.length > 0 && (
        <div className="ai-refs">
          <span className="ai-refs-label">Sources ({effectiveRefs.length})</span>
          {effectiveRefs.map((ref, idx) =>
            ref.kind === "ticket" && onOpenTicket ? (
              <button
                key={`${ref.kind}:${ref.id}:${idx}`}
                type="button"
                className="ref-chip ref-chip-clickable"
                title={ref.summary || ref.id}
                onClick={() => onOpenTicket(ref.id)}
              >
                {ref.kind} #{ref.shortId}
              </button>
            ) : (
              <span key={`${ref.kind}:${ref.id}:${idx}`} className="ref-chip" title={ref.summary || ref.id}>
                {ref.kind} #{ref.shortId}
              </span>
            )
          )}
        </div>
      )}
    </div>
  );
}

export default function ChatWidget({
  token,
  brandName,
  orgId = "",
  userId = "",
  mode = "customer",
  boundTicketId = "",
  canApproveHitl = false,
  isStaff = false,
  onTrace,
  onSseEvent,
  onOpenTicket = null,
  onUseDraft = null,
  onHitlRequired = null,
  onHitlResolved = null,
}) {
  const scopeKey = buildChatScopeKey({ orgId, userId, mode, boundTicketId });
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
  const [savedThreads, setSavedThreads] = useState([]);
  const [loadingConversations, setLoadingConversations] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);

  const abortRef = useRef(null);
  const messagesListRef = useRef(null);
  const streamSessionRef = useRef(0);
  const historyFetchGenRef = useRef(0);
  const seenSeqRef = useRef(new Set());
  const hydratedKeyRef = useRef("");
  const threadIdRef = useRef("");

  useEffect(() => {
    threadIdRef.current = threadId;
  }, [threadId]);

  async function loadConversationMessagesFromServer(targetThreadId, gen) {
    if (!token || !targetThreadId) return;
    setLoadingMessages(true);
    try {
      const res = await fetchConversationMessages({
        token,
        conversationId: targetThreadId,
        mode,
        ticketId: boundTicketId || "",
        limit: 100,
        onTrace,
      });
      if (historyFetchGenRef.current !== gen) return;
      setMessages(mapServerMessagesToUi(res?.messages || []));
    } catch (err) {
      if (historyFetchGenRef.current !== gen) return;
      if (err?.status !== 404) {
        setError(formatUserSafeError(err));
      }
    } finally {
      if (historyFetchGenRef.current === gen) {
        setLoadingMessages(false);
      }
    }
  }

  async function refreshConversationList(preferredKey = undefined) {
    if (!token) return;
    const storage = typeof window !== "undefined" ? window.localStorage : null;
    try {
      const res = await fetchChatConversations({
        token,
        mode,
        ticketId: boundTicketId || "",
        limit: 25,
        onTrace,
      });
      const expectedTicketId =
        mode === "copilot" ? (boundTicketId ? String(boundTicketId).trim() : null) : undefined;
      const reconciled = reconcileServerConversations(storage, scopeKey, res?.items || [], {
        preferredKey,
        preserveExplicitNew: preferredKey === undefined,
        expectedTicketId,
      });
      setSavedThreads(reconciled.threads || []);
    } catch {
      // Keep current thread list if metadata refresh fails after live turn
    }
  }

  async function handleSelectConversation(targetThreadId) {
    if (!token || !targetThreadId || submitting || streaming) return;
    abortRef.current?.abort();
    streamSessionRef.current += 1;
    seenSeqRef.current = new Set();
    const gen = ++historyFetchGenRef.current;

    const storage = typeof window !== "undefined" ? window.localStorage : null;
    const res = selectScopedThread(storage, scopeKey, targetThreadId);
    const chosen = (res?.threads || []).find((t) => t.key === targetThreadId) || null;

    setThreadId(targetThreadId);
    setMessages([]);
    setActiveJob(chosen?.activeJob || null);
    setLastSeq(chosen?.lastSeq || 0);
    setPendingHitl(chosen?.pendingHitl || null);
    setSavedThreads(res?.threads || savedThreads);
    setLiveStep("");
    setError("");
    setStreaming(false);
    setSubmitting(false);

    await loadConversationMessagesFromServer(targetThreadId, gen);
  }

  useEffect(() => {
    const hydrateId = `${scopeKey}::${Boolean(token)}`;
    if (hydratedKeyRef.current === hydrateId) return;
    abortRef.current?.abort();
    streamSessionRef.current += 1;
    seenSeqRef.current = new Set();
    const gen = ++historyFetchGenRef.current;

    hydratedKeyRef.current = hydrateId;
    setThreadId("");
    setMessages([]);
    setActiveJob(null);
    setLastSeq(0);
    setPendingHitl(null);
    setLiveStep("");
    setError("");
    setStreaming(false);
    setSubmitting(false);

    if (!token) {
      setSavedThreads([]);
      setLoadingConversations(false);
      setLoadingMessages(false);
      return;
    }

    let cancelled = false;
    async function hydrateFromBackend() {
      const storage = typeof window !== "undefined" ? window.localStorage : null;
      setLoadingConversations(true);
      try {
        const res = await fetchChatConversations({
          token,
          mode,
          ticketId: boundTicketId || "",
          limit: 25,
          onTrace,
        });
        if (cancelled || historyFetchGenRef.current !== gen) return;

        const expectedTicketId =
          mode === "copilot" ? (boundTicketId ? String(boundTicketId).trim() : null) : undefined;
        const reconciled = reconcileServerConversations(storage, scopeKey, res?.items || [], {
          preserveExplicitNew: true,
          expectedTicketId,
        });
        setSavedThreads(reconciled.threads || []);

        const chosen = reconciled.selectedThread;
        if (chosen?.threadId) {
          setThreadId(chosen.threadId);
          setActiveJob(chosen.activeJob || null);
          setLastSeq(chosen.lastSeq || 0);
          setPendingHitl(chosen.pendingHitl || null);
          if (chosen.source === "server") {
            await loadConversationMessagesFromServer(chosen.threadId, gen);
          } else if (Array.isArray(chosen.messages) && chosen.messages.length > 0) {
            setMessages(chosen.messages);
          }
        }
      } catch (err) {
        if (cancelled || historyFetchGenRef.current !== gen) return;
        setError(formatUserSafeError(err));
      } finally {
        if (!cancelled && historyFetchGenRef.current === gen) {
          setLoadingConversations(false);
        }
      }
    }

    hydrateFromBackend();
    return () => {
      cancelled = true;
      if (hydratedKeyRef.current === hydrateId) {
        hydratedKeyRef.current = "";
      }
    };
  }, [scopeKey, token]);

  useEffect(() => {
    const hydrateId = `${scopeKey}::${Boolean(token)}`;
    if (hydratedKeyRef.current !== hydrateId) return;
    if (!threadId && !activeJob && !pendingHitl && messages.length === 0) return;
    const storage = typeof window !== "undefined" ? window.localStorage : null;
    saveScopedConversation(storage, scopeKey, {
      threadId,
      messages,
      activeJob,
      lastSeq,
      pendingHitl,
    });
  }, [scopeKey, token, threadId, messages, activeJob, lastSeq, pendingHitl]);

  useEffect(() => {
    const el = messagesListRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, liveStep, streaming]);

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
            const createdTicketId = evt.data?.created_ticket_id || null;
            const escalatedId = evt.data?.escalated_ticket_id || null;
            const ticketAction = evt.data?.ticket_action || (createdTicketId ? "created" : escalatedId ? "escalated" : null);
            const actionTicketId = createdTicketId || escalatedId;
            const structuredResult =
              evt.data?.structured_result || evt.data?.metadata?.structured_result || null;
            const citations = Array.isArray(evt.data?.citations)
              ? evt.data.citations
              : Array.isArray(evt.data?.metadata?.citations)
                ? evt.data.metadata.citations
                : [];
            setMessages((prev) => {
              const last = prev[prev.length - 1];
              if (last?.role === "assistant" && last.streaming) {
                return [
                  ...prev.slice(0, -1),
                  {
                    role: "assistant",
                    content: finalText,
                    escalatedId: actionTicketId,
                    ticketAction,
                    structuredResult,
                    citations,
                    streaming: false,
                  },
                ];
              }
              return [
                ...prev,
                {
                  role: "assistant",
                  content: finalText,
                  escalatedId: actionTicketId,
                  ticketAction,
                  structuredResult,
                  citations,
                  streaming: false,
                },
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
            const finishedThread = evt.data?.thread_id || jobMeta?.thread_id || threadIdRef.current;
            if (finishedThread) {
              refreshConversationList(finishedThread);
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
            const errCode = evt.data?.code || "INTERNAL_ERROR";
            const errMsg = evt.data?.message || "The requested operation could not be completed.";
            const statusMap = {
              CONFLICT: 409,
              FORBIDDEN: 403,
              NOT_FOUND: 404,
              RATE_LIMITED: 429,
              TASK_TIMEOUT: 504,
              UNKNOWN_EXECUTION_STATE: 504,
              SERVICE_UNAVAILABLE: 503,
            };
            setError(
              formatUserSafeError({
                status: statusMap[errCode] || 400,
                code: errCode,
                message: errMsg,
              })
            );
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
    const rawPrompt = text.trim();
    if (!rawPrompt || !token || submitting || streaming) return;
    const safePrompt = redactSecretsInText(rawPrompt);
    setError("");
    setSubmitting(true);
    setMessage("");
    setMessages((prev) => [...prev, { role: "user", content: safePrompt }]);

    try {
      const body = buildChatRequestBody({
        message: safePrompt,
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
      setMessage(safePrompt);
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
          {(boundTicketId || threadId || activeJob?.job_id) && (
            <div className="btn-row" style={{ marginTop: 6 }}>
              {boundTicketId && <CopyBadge value={boundTicketId} short label="ticket_id" />}
              {threadId && <CopyBadge value={threadId} short label="thread_id" />}
              {activeJob?.job_id && <CopyBadge value={activeJob.job_id} short label="job_id" />}
            </div>
          )}
        </div>
        <div className="btn-row">
          {savedThreads.length > 0 && (
            <select
              className="thread-select"
              aria-label="Saved conversations"
              value={threadId || "__new__"}
              disabled={submitting || streaming || loadingConversations}
              onChange={(e) => {
                const val = e.target.value;
                if (val === "__new__") {
                  historyFetchGenRef.current += 1;
                  const storage = typeof window !== "undefined" ? window.localStorage : null;
                  startNewScopedThread(storage, scopeKey);
                  setThreadId("");
                  setMessages([]);
                  setActiveJob(null);
                  setLastSeq(0);
                  setPendingHitl(null);
                  setLoadingMessages(false);
                  setError("");
                } else {
                  handleSelectConversation(val);
                }
              }}
            >
              {!threadId && <option value="__new__">Current: New Chat</option>}
              {savedThreads.map((t) => (
                <option key={t.key} value={t.key}>
                  {t.title} ({t.messageCount ?? t.messages?.length ?? 0})
                </option>
              ))}
            </select>
          )}
          {(messages.length > 0 || threadId) && !streaming && !submitting && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                historyFetchGenRef.current += 1;
                const storage = typeof window !== "undefined" ? window.localStorage : null;
                startNewScopedThread(storage, scopeKey);
                setThreadId("");
                setMessages([]);
                setActiveJob(null);
                setLastSeq(0);
                setPendingHitl(null);
                setLoadingMessages(false);
                setError("");
              }}
            >
              + New Chat
            </button>
          )}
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

      <div className="chat-messages" ref={messagesListRef}>
        {(loadingConversations || loadingMessages) && messages.length === 0 && (
          <div className="typing-status" style={{ marginBottom: 12 }}>
            <span className="pulse-dot" />
            <span>{loadingMessages ? "Loading conversation history..." : "Syncing saved conversations..."}</span>
          </div>
        )}
        {!loadingConversations && !loadingMessages && messages.length === 0 && (
          <div className="empty-chat">
            <div className="empty-hero">
              <div className="empty-hero-top">
                {brandName === "ਮਿੱਤਰਾਂ ਦਾ Agent" && (
                  <img src="/mitran-mark.png" alt="ਮਿੱਤਰਾਂ ਦਾ Agent" className="chat-hero-mark" />
                )}
                <div>
                  <div className="empty-hero-badge">
                    {mode === "copilot" ? "AI Copilot" : "24/7 Support"}
                  </div>
                  <h4>
                    {mode === "copilot"
                      ? "Private Agent Copilot Ready"
                      : `How can ${brandName} help today?`}
                  </h4>
                </div>
              </div>
              <p className="muted">
                {mode === "copilot"
                  ? "Summarize this ticket, check internal staff playbooks, or draft a polished reply."
                  : "Ask about tickets, billing, invoices, or product troubleshooting—or try a prompt below:"}
              </p>
            </div>
            {savedThreads.length > 0 && !threadId && (
              <div className="suggestion-list" style={{ marginBottom: 12 }}>
                <div className="muted" style={{ fontSize: "0.85em", marginBottom: 4 }}>
                  Synced cloud conversations ({savedThreads.length}):
                </div>
                {savedThreads.slice(0, 4).map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    className="chip-btn"
                    disabled={!token || submitting || streaming}
                    onClick={() => handleSelectConversation(t.key)}
                  >
                    <span>
                      {t.title} ({t.messageCount ?? t.messages?.length ?? 0} msgs)
                    </span>
                    <span className="chip-arrow">→</span>
                  </button>
                ))}
              </div>
            )}
            <div className="suggestion-list">
              {suggestions.map((s) => (
                <button
                  key={s}
                  type="button"
                  className="chip-btn"
                  disabled={!token || submitting || streaming}
                  onClick={() => sendPrompt(s)}
                >
                  <span>{s}</span>
                  <span className="chip-arrow">→</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((m, idx) => {
          const copilotParsed =
            mode === "copilot" && m.role === "assistant" && !m.streaming
              ? extractValidatedCustomerDraft(m.content)
              : null;
          return (
          <div key={idx} className={`bubble bubble-${m.role}`}>
            <div className="bubble-meta">
              <span className="bubble-sender">
                {m.role === "user"
                  ? "You"
                  : m.role === "system"
                    ? "System · HITL"
                    : mode === "copilot"
                      ? "Copilot AI (Private)"
                      : `${brandName} AI`}
              </span>
              {m.streaming && <span className="pill pill-blue">Live</span>}
            </div>
            <div className="bubble-text">
              {m.role === "assistant" ? (
                copilotParsed && copilotParsed.hasSections ? (
                  <div className="copilot-sections">
                    {copilotParsed.privateSummary && (
                      <div className="copilot-panel copilot-private">
                        <div className="copilot-panel-head">
                          <span className="pill pill-amber">Private Internal Analysis</span>
                          <span className="muted">Hidden from customer</span>
                        </div>
                        <AssistantMessageContent
                          content={copilotParsed.privateSummary}
                          onOpenTicket={onOpenTicket}
                        />
                      </div>
                    )}
                    {copilotParsed.customerDraft && (
                      <div className="copilot-panel copilot-draft">
                        <div className="copilot-panel-head">
                          <span className="pill pill-green">Suggested Customer Reply</span>
                          <span className="muted">Review before sending</span>
                        </div>
                        <AssistantMessageContent
                          content={copilotParsed.customerDraft}
                          onOpenTicket={onOpenTicket}
                        />
                      </div>
                    )}
                  </div>
                ) : (
                  <AssistantMessageContent
                    content={m.content}
                    structuredResult={m.structuredResult || null}
                    citations={m.citations || []}
                    token={token}
                    isStaff={Boolean(isStaff || mode === "copilot" || canApproveHitl)}
                    onTrace={onTrace}
                    onOpenTicket={onOpenTicket}
                  />
                )
              ) : (
                m.content
              )}
            </div>
            {m.escalatedId && onOpenTicket && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                style={{ marginTop: 10 }}
                onClick={() => onOpenTicket(m.escalatedId)}
              >
                {m.ticketAction === "created" ? "Ticket Created" : "Ticket Escalated"} (
                {m.escalatedId.slice(0, 8)}...) → Open Ticket
              </button>
            )}
            {mode === "copilot" &&
              m.role === "assistant" &&
              !m.streaming &&
              onUseDraft &&
              copilotParsed?.hasValidatedDraft &&
              copilotParsed?.draftText && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  style={{ marginTop: 10 }}
                  onClick={() => onUseDraft(copilotParsed.draftText)}
                >
                  Copy Draft to Customer Reply
                </button>
              )}
          </div>
          );
        })}

        {(submitting || streaming) && (
          <div className="typing-status">
            <span className="pulse-dot" />
            <span>{liveStep || (submitting ? "Queueing request..." : "Thinking...")}</span>
          </div>
        )}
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
