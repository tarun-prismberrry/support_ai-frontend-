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
import {
  buildChatScopeKey,
  mapServerMessagesToUi,
  reconcileServerConversations,
  saveScopedConversation,
  saveStructuredResultForThread,
  selectScopedThread,
  startNewScopedThread,
} from "../lib/chatStorage";
import ChatTicketListPanel from "./ChatTicketListPanel";
import CopyBadge from "./CopyBadge";
import { Icon } from "./Icons";

const CUSTOMER_SUGGESTIONS = [
  { icon: "ticket", label: "Show all my tickets", prompt: "Show all my tickets" },
  { icon: "receipt", label: "Explain my latest invoice", prompt: "Show my invoices and explain my latest invoice." },
  { icon: "wrench", label: "Troubleshoot a product issue", prompt: "Why is my API Gateway Pro returning 502 errors?" },
];

const COPILOT_SUGGESTIONS = [
  "Summarize this customer ticket including internal notes and linked invoice details.",
  "Summarize internal notes and draft a polite customer reply.",
  "Search internal_staff KB for refund exception rules.",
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
                  <code>#{t.shortId}</code>
                  <span className="sp" />
                  <small className="link">Open →</small>
                </div>
                <div className="ai-ticket-title">{t.title}</div>
              </button>
            ) : (
              <div key={t.id} className="ai-ticket-item" title={t.id}>
                <div className="ai-ticket-top">
                  <span className={`pill pill-${tone}`}>{formatStatusLabel(t.status)}</span>
                  <code>#{t.shortId}</code>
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
            <ol key={idx} start={block.start || 1} className="ai-list">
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
              <span
                key={`${ref.kind}:${ref.id}:${idx}`}
                className="ref-chip"
                title={ref.summary || ref.id}
              >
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
  userName = "",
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
  onCreateTicket = null,
  onCloseModal = null,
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
  const [historyModalOpen, setHistoryModalOpen] = useState(false);

  const abortRef = useRef(null);
  const messagesListRef = useRef(null);
  const streamSessionRef = useRef(0);
  const historyFetchGenRef = useRef(0);
  const seenSeqRef = useRef(new Set());
  const hydratedKeyRef = useRef("");
  const threadIdRef = useRef("");

  const firstName = String(userName || "").trim().split(/\s+/)[0] || "there";
  const isPrimaryBrand = brandName === "ਮਿੱਤਰਾਂ ਦਾ Agent";

  useEffect(() => {
    threadIdRef.current = threadId;
  }, [threadId]);

  useEffect(() => {
    if (!token || !pendingHitl || pendingHitl.status !== "pending" || !pendingHitl.invoice_id) {
      return undefined;
    }
    let cancelled = false;
    async function checkInvoiceResolved() {
      try {
        const inv = await apiRequest(`/api/v1/invoices/${pendingHitl.invoice_id}`, {
          token,
        });
        if (cancelled || !inv) return;
        const remaining = Number(
          inv.remaining_balance ?? Number(inv.amount || 0) - Number(inv.refunded_amount || 0)
        );
        if (inv.status === "refunded" || remaining <= 0) {
          const noticeText = `Refund of $${inv.refunded_amount || pendingHitl.amount} for invoice ${pendingHitl.invoice_id.slice(0, 8)}... has been approved and processed.`;
          setMessages((prev) => {
            if (prev.some((m) => m.content === noticeText)) return prev;
            return [
              ...prev,
              {
                role: "assistant",
                content: noticeText,
                citations: [
                  {
                    source_type: "invoice",
                    identifier: String(pendingHitl.invoice_id),
                    summary: `Invoice ${pendingHitl.invoice_id.slice(0, 8)}: ${inv.status}, refunded $${inv.refunded_amount || pendingHitl.amount}.`,
                  },
                ],
                streaming: false,
              },
            ];
          });
          setPendingHitl(null);
        }
      } catch {
        // Ignore transient lookup errors during polling
      }
    }
    checkInvoiceResolved();
    const timer = setInterval(checkInvoiceResolved, 5000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [token, pendingHitl?.status, pendingHitl?.invoice_id]);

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
      setMessages(mapServerMessagesToUi(res?.messages || [], targetThreadId));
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

  function handleStartNewChat() {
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
    setHistoryModalOpen(false);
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
    setHistoryModalOpen(false);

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
    setLiveStep(reconnectAttempt > 0 ? "Reconnecting..." : "Thinking...");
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
            setLiveStep(`${evt.data?.step || "processing"}`);
          } else if (evt.event === "tool_call") {
            setLiveStep(`Checking ${evt.data?.tool || "tool"}...`);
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
            const ticketAction =
              evt.data?.ticket_action || (createdTicketId ? "created" : escalatedId ? "escalated" : null);
            const actionTicketId = createdTicketId || escalatedId;
            const structuredResult =
              evt.data?.structured_result || evt.data?.metadata?.structured_result || null;
            const citations = Array.isArray(evt.data?.citations)
              ? evt.data.citations
              : Array.isArray(evt.data?.metadata?.citations)
                ? evt.data.metadata.citations
                : [];
            if (structuredResult) {
              saveStructuredResultForThread(
                threadIdRef.current || threadId,
                finalText,
                structuredResult,
                citations
              );
            }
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
            setLiveStep("Awaiting admin approval");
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

  const hitlCard = pendingHitl && pendingHitl.status === "pending" && (
    <div className="copilot-card private-card">
      <div className="copilot-card-head">
        <h4>
          <Icon name="shield" size={15} />
          Pending refund approval
        </h4>
        <span className="pill progress">${pendingHitl.amount}</span>
      </div>
      <div className="muted" style={{ marginBottom: 8 }}>
        Invoice <code>{pendingHitl.invoice_id.slice(0, 8)}...</code>
      </div>
      {canApproveHitl ? (
        <div className="stack" style={{ gap: 8 }}>
          <input
            className="control"
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            placeholder="Rejection reason (min 3 chars)"
            disabled={hitlSubmitting}
          />
          <div className="flex wrap">
            <button
              type="button"
              className="btn primary btn-sm"
              disabled={hitlSubmitting}
              onClick={() => handleHitlDecision("approved")}
            >
              {hitlSubmitting ? "Working..." : "Approve"}
            </button>
            <button
              type="button"
              className="btn btn-danger btn-sm"
              disabled={hitlSubmitting || rejectReason.trim().length < 3}
              onClick={() => handleHitlDecision("rejected")}
            >
              Reject
            </button>
          </div>
        </div>
      ) : (
        <small>Awaiting Organization Admin approval in Billing.</small>
      )}
    </div>
  );

  // ---------------- COPILOT SIDEBAR MODE ----------------
  if (mode === "copilot") {
    return (
      <div className="chat-widget copilot-mode">
        <div className="apart aihead">
          <div className="flex">
            <span className="aiicon">
              <Icon name="sparkles" size={18} />
            </span>
            <div>
              <h3>AI Copilot</h3>
              <small>Private · not sent to customer</small>
            </div>
          </div>
          <div className="line">
            {(messages.length > 0 || threadId) && !streaming && !submitting && (
              <button
                type="button"
                className="ico"
                title="New Copilot thread"
                aria-label="New Copilot thread"
                onClick={handleStartNewChat}
              >
                <Icon name="plus" size={16} />
              </button>
            )}
            {onCloseModal && (
              <button
                type="button"
                className="ico"
                aria-label="Close Copilot"
                onClick={onCloseModal}
              >
                <Icon name="x" size={17} />
              </button>
            )}
          </div>
        </div>

        {(savedThreads.length > 0 || boundTicketId || activeJob) && (
          <div className="chat-meta-bar">
            {savedThreads.length > 0 && (
              <select
                style={{ fontSize: "0.78rem", minHeight: 28, padding: "2px 26px 2px 8px", maxWidth: "68%" }}
                aria-label="Saved Copilot threads"
                value={threadId || "__new__"}
                disabled={submitting || streaming || loadingConversations}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === "__new__") handleStartNewChat();
                  else handleSelectConversation(val);
                }}
              >
                {!threadId && <option value="__new__">New thread</option>}
                {savedThreads.map((t) => (
                  <option key={t.key} value={t.key}>
                    {t.title} ({t.messageCount ?? t.messages?.length ?? 0})
                  </option>
                ))}
              </select>
            )}
            {boundTicketId && (
              <CopyBadge value={boundTicketId} short label="TKT" />
            )}
            {activeJob && !streaming && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => startStream(activeJob, lastSeq, 0)}
              >
                Replay
              </button>
            )}
            {streaming && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => abortRef.current?.abort()}
              >
                Stop
              </button>
            )}
          </div>
        )}

        <div className="chat-messages" ref={messagesListRef}>
          {(loadingConversations || loadingMessages) && messages.length === 0 && (
            <div className="typing-status">
              <span className="pulse-dot" />
              <span>{loadingMessages ? "Loading thread..." : "Syncing threads..."}</span>
            </div>
          )}

          {!loadingConversations && !loadingMessages && messages.length === 0 && (
            <div className="stack" style={{ gap: 10 }}>
              <div className="copilot-card">
                <p className="sm quiet">
                  Ask privately about this ticket, internal notes, linked invoices, or staff KB
                  policies. Nothing is sent to the customer unless you insert and send it.
                </p>
              </div>
              <div className="label" style={{ paddingLeft: 4 }}>
                Suggestions
              </div>
              {COPILOT_SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  type="button"
                  className="idea"
                  disabled={!token || submitting || streaming}
                  onClick={() => sendPrompt(s)}
                >
                  <Icon name="sparkles" size={14} />
                  <span>{s}</span>
                </button>
              ))}
            </div>
          )}

          {messages.map((m, idx) => {
            if (m.role === "user") {
              return (
                <div key={idx} className="copilot-user-q">
                  {m.content}
                </div>
              );
            }
            if (m.role === "system") {
              return (
                <div key={idx} className="bubble-system">
                  {m.content}
                </div>
              );
            }

            const copilotParsed =
              !m.streaming ? extractValidatedCustomerDraft(m.content) : null;

            if (copilotParsed && copilotParsed.hasSections) {
              return (
                <div key={idx} className="stack" style={{ gap: 10 }}>
                  {copilotParsed.privateSummary && (
                    <div className="copilot-card private-card">
                      <div className="copilot-card-head">
                        <h4>
                          <Icon name="lockKey" size={15} />
                          Private summary
                        </h4>
                        <span className="pill progress">Staff only</span>
                      </div>
                      <AssistantMessageContent
                        content={copilotParsed.privateSummary}
                        onOpenTicket={onOpenTicket}
                      />
                    </div>
                  )}
                  {copilotParsed.customerDraft && (
                    <div className="copilot-card draft">
                      <div className="copilot-card-head">
                        <h4>
                          <Icon name="wand" size={15} />
                          Draft reply
                        </h4>
                        <span className="pill private">Review first</span>
                      </div>
                      <AssistantMessageContent
                        content={copilotParsed.customerDraft}
                        onOpenTicket={onOpenTicket}
                      />
                      {onUseDraft &&
                        copilotParsed.hasValidatedDraft &&
                        copilotParsed.draftText && (
                          <div className="flex" style={{ marginTop: 12 }}>
                            <button
                              type="button"
                              className="btn purple sp"
                              aria-label="Copy Draft to Customer Reply"
                              title="Copy Draft to Customer Reply (does not auto-send)"
                              onClick={() => onUseDraft(copilotParsed.draftText)}
                            >
                              <Icon name="cornerDownLeft" size={15} />
                              Insert draft
                            </button>
                          </div>
                        )}
                    </div>
                  )}
                </div>
              );
            }

            return (
              <div key={idx} className="copilot-card">
                <div className="copilot-card-head">
                  <h4>
                    <Icon name="sparkles" size={15} />
                    Copilot
                  </h4>
                  {m.streaming && <span className="pill open">Live</span>}
                </div>
                <AssistantMessageContent
                  content={m.content}
                  structuredResult={m.structuredResult || null}
                  citations={m.citations || []}
                  token={token}
                  isStaff={Boolean(isStaff || mode === "copilot" || canApproveHitl)}
                  onTrace={onTrace}
                  onOpenTicket={onOpenTicket}
                />
                {m.escalatedId && onOpenTicket && (
                  <button
                    type="button"
                    className="btn btn-sm topspace"
                    onClick={() => onOpenTicket(m.escalatedId)}
                  >
                    Open ticket #{m.escalatedId.slice(0, 8)} →
                  </button>
                )}
              </div>
            );
          })}

          {(submitting || streaming) && (
            <div className="typing-status">
              <span className="pulse-dot" />
              <span>{liveStep || (submitting ? "Sending..." : "Thinking...")}</span>
            </div>
          )}

          {hitlCard}
        </div>

        {error && <div className="alert-error compact">{error}</div>}

        <form
          className="ask-box"
          onSubmit={(e) => {
            e.preventDefault();
            sendPrompt(message);
          }}
        >
          <input
            value={message}
            disabled={!token || submitting || streaming}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Ask privately about this ticket..."
          />
          <button
            type="submit"
            className="btn btn-copilot-send"
            aria-label="Send to Copilot"
            disabled={!token || submitting || streaming || !message.trim()}
          >
            <Icon name="send" size={15} />
          </button>
        </form>
      </div>
    );
  }

  // ---------------- CUSTOMER SUPPORT CHAT MODE ----------------
  const historyList = (
    <div className="stack" style={{ gap: 2 }}>
      {savedThreads.length === 0 && !loadingConversations && (
        <div className="muted" style={{ padding: "8px 10px" }}>
          No past conversations yet.
        </div>
      )}
      {savedThreads.map((t) => (
        <button
          key={t.key}
          type="button"
          className={`choice ${threadId === t.key ? "active" : ""}`}
          disabled={submitting || streaming}
          onClick={() => handleSelectConversation(t.key)}
        >
          <Icon name="message" size={15} />
          <span className="clip sp">{t.title}</span>
          <small>{t.messageCount ?? t.messages?.length ?? 0}</small>
        </button>
      ))}
    </div>
  );

  return (
    <div className="chat">
      <aside className="history">
        <button type="button" className="btn primary" onClick={handleStartNewChat}>
          <Icon name="plus" size={16} />
          New chat
        </button>
        <div className="label" style={{ padding: "12px 10px 4px" }}>
          Recent conversations
        </div>
        <div className="scroll grow">{historyList}</div>
        {onCreateTicket && (
          <button type="button" className="btn" onClick={onCreateTicket}>
            <Icon name="ticketPlus" size={16} />
            Create a ticket
          </button>
        )}
      </aside>

      <section className="chatbody">
        <div className="apart chatbar">
          <div className="flex">
            <button
              type="button"
              className="btn btn-sm mob"
              onClick={() => setHistoryModalOpen(true)}
            >
              <Icon name="history" size={15} />
              History
            </button>
            <strong className="sm">{brandName} Assistant</strong>
            {threadId && <CopyBadge value={threadId} short label="chat" />}
          </div>
          <div className="line">
            {activeJob && !streaming && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => startStream(activeJob, lastSeq, 0)}
              >
                Replay
              </button>
            )}
            {streaming && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => abortRef.current?.abort()}
              >
                Stop
              </button>
            )}
            <button
              type="button"
              className="btn btn-sm mob"
              onClick={handleStartNewChat}
            >
              <Icon name="plus" size={15} />
              New
            </button>
          </div>
        </div>

        <div className="chat-messages" ref={messagesListRef}>
          <div className="chat-stream-inner" style={{ flex: messages.length === 0 ? 1 : undefined }}>
            {(loadingConversations || loadingMessages) && messages.length === 0 && (
              <div className="typing-status" style={{ margin: "24px auto" }}>
                <span className="pulse-dot" />
                <span>{loadingMessages ? "Loading conversation..." : "Syncing conversations..."}</span>
              </div>
            )}

            {!loadingConversations && !loadingMessages && messages.length === 0 && (
              <div className="welcome">
                {isPrimaryBrand ? (
                  <img src="/mitran-mark.png" alt={brandName} />
                ) : (
                  <div className="brand-org-badge" style={{ width: 52, height: 52, fontSize: "1.4rem", background: "#224fd4" }}>
                    {brandName[0]}
                  </div>
                )}
                <h1>Hi {firstName}, how can we help?</h1>
                <p className="quiet">
                  Ask about your tickets, invoices, policies, or product troubleshooting.
                </p>
                <div className="panel">
                  {CUSTOMER_SUGGESTIONS.map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      className="choice"
                      disabled={!token || submitting || streaming}
                      onClick={() => sendPrompt(item.prompt)}
                    >
                      <Icon name={item.icon} size={18} />
                      <span className="sp">{item.label}</span>
                      <Icon name="chevronRight" size={16} />
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((m, idx) => (
              <div key={idx} className={`bubble-row ${m.role === "user" ? "user" : "assistant"}`}>
                {m.role === "user" ? (
                  <div className="bubble-self">{m.content}</div>
                ) : m.role === "system" ? (
                  <div className="bubble-system">{m.content}</div>
                ) : (
                  <div className="flex bubble-assistant-wrap" style={{ alignItems: "flex-start" }}>
                    {isPrimaryBrand ? (
                      <img
                        src="/mitran-mark.png"
                        alt=""
                        style={{ width: 28, height: 28, objectFit: "contain", flex: "none", marginTop: 2 }}
                      />
                    ) : (
                      <span className="avatar tiny">{brandName[0]}</span>
                    )}
                    <div className="sp">
                      <AssistantMessageContent
                        content={m.content}
                        structuredResult={m.structuredResult || null}
                        citations={m.citations || []}
                        token={token}
                        isStaff={Boolean(isStaff || canApproveHitl)}
                        onTrace={onTrace}
                        onOpenTicket={onOpenTicket}
                      />
                      {m.escalatedId && onOpenTicket && (
                        <button
                          type="button"
                          className="btn primary btn-sm topspace"
                          onClick={() => onOpenTicket(m.escalatedId)}
                        >
                          <Icon name="ticket" size={14} />
                          {m.ticketAction === "created" ? "Ticket created" : "Ticket escalated"} (#
                          {m.escalatedId.slice(0, 8)}) → View
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            ))}

            {(submitting || streaming) && (
              <div className="typing-status">
                <span className="pulse-dot" />
                <span>{liveStep || (submitting ? "Sending..." : "Thinking...")}</span>
              </div>
            )}

            {hitlCard}
          </div>
        </div>

        <div className="chat-composer-bar">
          {error && <div className="alert-error compact" style={{ marginBottom: 8 }}>{error}</div>}
          <form
            className="chat-composer-pill"
            onSubmit={(e) => {
              e.preventDefault();
              sendPrompt(message);
            }}
          >
            <input
              value={message}
              disabled={!token || submitting || streaming}
              onChange={(e) => setMessage(e.target.value)}
              placeholder={`Message ${brandName} support...`}
            />
            <button
              type="submit"
              className="btn primary round"
              aria-label="Send message"
              disabled={!token || submitting || streaming || !message.trim()}
            >
              <Icon name="send" size={16} />
            </button>
          </form>
        </div>
      </section>

      {historyModalOpen && (
        <div
          className="modal-backdrop"
          onClick={(e) => e.target === e.currentTarget && setHistoryModalOpen(false)}
        >
          <div className="modal-card">
            <div className="apart dhead">
              <h3>Conversations</h3>
              <button
                type="button"
                className="ico"
                aria-label="Close"
                onClick={() => setHistoryModalOpen(false)}
              >
                <Icon name="x" size={17} />
              </button>
            </div>
            <div className="dbody flush">{historyList}</div>
          </div>
        </div>
      )}
    </div>
  );
}
