"use client";

import { useEffect, useState } from "react";
import { apiRequest } from "../lib/api";
import {
  buildApproveRefundBody,
  buildCustomerMap,
  buildRejectRefundBody,
  formatTimestamp,
  formatUserSafeError,
  getAllowedTicketTransitions,
  resolveCustomerInfo,
} from "../lib/supportHelpers";
import { formatStatusLabel, getStatusTone } from "../lib/messageFormatter";
import ChatWidget from "./ChatWidget";
import CopyBadge from "./CopyBadge";

function newIdemKey() {
  return `ui-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export default function AgentPortal({
  token,
  user,
  brand,
  onTrace,
  onSseEvent,
  pendingHitls = [],
  onHitlRequired = null,
  onHitlResolved = null,
}) {
  const isAdmin =
    user.permissions.includes("*") || user.permissions.includes("role.manage");
  const canApproveHitl =
    user.permissions.includes("*") || user.permissions.includes("refund.approve");
  const canWriteKb =
    isAdmin || user.permissions.includes("kb.write");
  const canDeleteKb =
    isAdmin || user.permissions.includes("kb.delete");
  const [tab, setTab] = useState("inbox");

  // Inbox state
  const [tickets, setTickets] = useState([]);
  const [agents, setAgents] = useState([]);
  const [customersById, setCustomersById] = useState({});
  const [statusFilter, setStatusFilter] = useState("");
  const [assignmentFilter, setAssignmentFilter] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [selected, setSelected] = useState(null);
  const [messages, setMessages] = useState([]);
  const [notes, setNotes] = useState([]);
  const [replyText, setReplyText] = useState("");
  const [noteText, setNoteText] = useState("");
  const [myAvailable, setMyAvailable] = useState(user.is_available !== false);
  const [submittingAvailability, setSubmittingAvailability] = useState(false);
  const [submittingAssign, setSubmittingAssign] = useState(false);

  // Billing state
  const [invoices, setInvoices] = useState([]);
  const [invoiceId, setInvoiceId] = useState("");
  const [refundAmount, setRefundAmount] = useState("150.00");
  const [refundReason, setRefundReason] = useState("Service outage credit");
  const [idemKey, setIdemKey] = useState(newIdemKey);
  const [approvalToken, setApprovalToken] = useState("");
  const [billingResult, setBillingResult] = useState(null);

  // KB state
  const [kbQuery, setKbQuery] = useState("refund");
  const [kbTier, setKbTier] = useState("");
  const [kbLimit, setKbLimit] = useState(5);
  const [kbSiblingWindow, setKbSiblingWindow] = useState(0);
  const [kbResults, setKbResults] = useState([]);
  const [kbSearching, setKbSearching] = useState(false);
  const [kbSearchStats, setKbSearchStats] = useState(null);
  const [kbRagHealth, setKbRagHealth] = useState(null);
  const [kbTestingHealth, setKbTestingHealth] = useState(false);
  const [kbDocs, setKbDocs] = useState([]);
  const [kbLoadingDocs, setKbLoadingDocs] = useState(false);
  const [kbUploadFile, setKbUploadFile] = useState(null);
  const [kbUploadTitle, setKbUploadTitle] = useState("");
  const [kbUploadTier, setKbUploadTier] = useState("public");
  const [kbUploadDocId, setKbUploadDocId] = useState("");
  const [kbUploading, setKbUploading] = useState(false);
  const [kbActiveJob, setKbActiveJob] = useState(null);
  const [kbPollingJob, setKbPollingJob] = useState(false);
  const [kbActionNotice, setKbActionNotice] = useState("");
  const [kbDeletingId, setKbDeletingId] = useState("");

  // Admin state
  const [roles, setRoles] = useState([]);
  const [permissions, setPermissions] = useState([]);
  const [users, setUsers] = useState([]);
  const [auditLogs, setAuditLogs] = useState([]);
  const [routingSettings, setRoutingSettings] = useState(null);
  const [savingRouting, setSavingRouting] = useState(false);
  const [error, setError] = useState("");
  const [submittingStatus, setSubmittingStatus] = useState(false);
  const [submittingReply, setSubmittingReply] = useState(false);
  const [submittingNote, setSubmittingNote] = useState(false);
  const [submittingBilling, setSubmittingBilling] = useState(false);
  const [submittingHitlKey, setSubmittingHitlKey] = useState("");
  const [hitlRejectReason, setHitlRejectReason] = useState("Rejected by Org Admin");

  const myUserId = user.user_id || user.id;

  function agentLabel(agentId) {
    if (!agentId) return "Unassigned";
    const match = agents.find((a) => a.id === agentId);
    return match ? match.full_name : `${agentId.slice(0, 8)}...`;
  }

  function senderLabel(msg) {
    if (msg.sender_type === "customer") {
      const cust = resolveCustomerInfo(selected, customersById);
      return cust.resolved ? `${cust.name} (customer)` : "customer";
    }
    if (msg.sender_type === "support_agent" && msg.sender_id) {
      const match = agents.find((a) => a.id === msg.sender_id);
      return match ? `${match.full_name} (support_agent)` : "support_agent";
    }
    return msg.sender_type;
  }

  async function loadAgents() {
    try {
      const list = await apiRequest("/api/v1/users/agents", { token, onTrace });
      setAgents(list);
      const me = list.find((a) => a.id === myUserId);
      if (me) setMyAvailable(me.is_available);
    } catch {
      // Non-blocking if caller only has restricted views
    }
  }

  async function loadCustomers() {
    try {
      const list = await apiRequest("/api/v1/customers?limit=50", { token, onTrace });
      setCustomersById((prev) => ({ ...prev, ...buildCustomerMap(list) }));
    } catch {
      // Non-blocking if caller lacks customer CRM list permission
    }
  }

  async function loadTickets(selectId = null) {
    setError("");
    try {
      const params = new URLSearchParams({ limit: "30" });
      if (statusFilter) params.set("status", statusFilter);
      if (assignmentFilter === "unassigned") {
        params.set("unassigned", "true");
      } else if (assignmentFilter === "mine" && myUserId) {
        params.set("assigned_agent_id", myUserId);
      } else if (assignmentFilter) {
        params.set("assigned_agent_id", assignmentFilter);
      }
      if (searchQuery.trim()) params.set("query", searchQuery.trim());
      const [rows] = await Promise.all([
        apiRequest(`/api/v1/tickets?${params}`, { token, onTrace }),
        loadAgents(),
        loadCustomers(),
      ]);
      setTickets(rows);
      const target = selectId || selected?.id;
      const found = target ? rows.find((r) => r.id === target) : rows[0];
      if (found) await openTicket(found);
      else setSelected(null);
    } catch (err) {
      setError(`${err.code}: ${err.message}`);
    }
  }

  async function openTicket(ticket) {
    setSelected(ticket);
    setError("");
    try {
      const [msgs, nts, custDetail] = await Promise.all([
        apiRequest(`/api/v1/tickets/${ticket.id}/messages`, { token, onTrace }),
        apiRequest(`/api/v1/tickets/${ticket.id}/notes`, { token, onTrace }),
        ticket.customer_id && !customersById[ticket.customer_id]
          ? apiRequest(`/api/v1/customers/${ticket.customer_id}`, { token, onTrace }).catch(() => null)
          : Promise.resolve(null),
      ]);
      if (custDetail?.id) {
        setCustomersById((prev) => ({ ...prev, [custDetail.id]: custDetail }));
      }
      setMessages(msgs);
      setNotes(nts);
    } catch (err) {
      setError(`${err.code}: ${err.message}`);
    }
  }

  async function loadInvoices() {
    setError("");
    try {
      const [rows] = await Promise.all([
        apiRequest("/api/v1/invoices?limit=25", { token, onTrace }),
        loadCustomers(),
      ]);
      setInvoices(rows);
      if (rows.length > 0 && !invoiceId) setInvoiceId(rows[0].id);
    } catch (err) {
      setError(`${err.code}: ${err.message}`);
    }
  }

  async function checkKbServiceHealth() {
    setKbTestingHealth(true);
    try {
      const health = await apiRequest("/api/v1/kb/rag-health", {
        token,
        onTrace,
      });
      setKbRagHealth(health);
    } catch (err) {
      setKbRagHealth({
        configured: false,
        mode: "local_db",
        healthy: false,
        status: "unavailable",
        latency_ms: null,
        detail: formatUserSafeError(err),
      });
    } finally {
      setKbTestingHealth(false);
    }
  }

  async function loadKb(e, overrides = null) {
    if (e) e.preventDefault();
    const effectiveQuery =
      overrides && overrides.query !== undefined ? overrides.query : kbQuery;
    const effectiveTier =
      overrides && overrides.tier !== undefined ? overrides.tier : kbTier;
    const effectiveLimit =
      overrides && overrides.limit !== undefined ? overrides.limit : kbLimit;
    const effectiveSiblingWindow =
      overrides && overrides.siblingWindow !== undefined
        ? overrides.siblingWindow
        : kbSiblingWindow;

    setKbSearching(true);
    setError("");
    const startedAt = performance.now();
    try {
      const res = await apiRequest("/api/v1/kb/search", {
        method: "POST",
        token,
        onTrace,
        body: {
          query: effectiveQuery.trim() || null,
          access_level: effectiveTier || null,
          limit: Number(effectiveLimit) || 5,
          sibling_window: Number(effectiveSiblingWindow) || 0,
        },
      });
      const items = res.results || [];
      const elapsedMs = Math.round(performance.now() - startedAt);
      const siblingCount = items.filter((item) => item.is_sibling).length;
      setKbResults(items);
      setKbSearchStats({
        elapsedMs,
        total: items.length,
        primaryCount: items.length - siblingCount,
        siblingCount,
        tier: effectiveTier || "all authorized",
      });
    } catch (err) {
      setKbResults([]);
      setKbSearchStats(null);
      setError(`${err.code} (${err.status}): ${err.message}`);
    } finally {
      setKbSearching(false);
    }
  }

  async function loadKbDocuments() {
    setKbLoadingDocs(true);
    try {
      const docs = await apiRequest("/api/v1/kb/documents?limit=25", {
        token,
        onTrace,
      });
      setKbDocs(Array.isArray(docs) ? docs : []);
    } catch (err) {
      setKbDocs([]);
      setKbActionNotice(formatUserSafeError(err));
    } finally {
      setKbLoadingDocs(false);
    }
  }

  async function handleKbUpload(e) {
    e.preventDefault();
    if (!kbUploadFile || kbUploading) return;
    setKbUploading(true);
    setKbActionNotice("");
    setError("");
    try {
      const formData = new FormData();
      formData.append("file", kbUploadFile);
      formData.append("access_level", kbUploadTier);
      if (kbUploadTitle.trim()) formData.append("title", kbUploadTitle.trim());
      if (kbUploadDocId.trim()) formData.append("document_id", kbUploadDocId.trim());

      const job = await apiRequest("/api/v1/kb/documents/upload", {
        method: "POST",
        token,
        onTrace,
        body: formData,
      });
      setKbActiveJob(job);
      setKbActionNotice(
        `Queued ingestion job ${job.job_id} (${job.status}) for document ${job.document_id}`
      );
      setKbUploadFile(null);
      setKbUploadTitle("");
      setKbUploadDocId("");
      const fileInput = document.getElementById("kb-pdf-file-input");
      if (fileInput) fileInput.value = "";
      await loadKbDocuments();
    } catch (err) {
      setKbActionNotice(formatUserSafeError(err));
    } finally {
      setKbUploading(false);
    }
  }

  async function handlePollKbJob(jobId) {
    if (!jobId || kbPollingJob) return;
    setKbPollingJob(true);
    setKbActionNotice("");
    try {
      const job = await apiRequest(`/api/v1/kb/jobs/${jobId}`, {
        token,
        onTrace,
      });
      setKbActiveJob(job);
      if (["completed", "indexed", "succeeded"].includes((job.status || "").toLowerCase())) {
        await Promise.all([loadKbDocuments(), loadKb()]);
      }
    } catch (err) {
      setKbActionNotice(formatUserSafeError(err));
    } finally {
      setKbPollingJob(false);
    }
  }

  async function handleDeleteKbDocument(docId) {
    if (!docId || kbDeletingId) return;
    setKbDeletingId(docId);
    setKbActionNotice("");
    try {
      const res = await apiRequest(`/api/v1/kb/documents/${docId}`, {
        method: "DELETE",
        token,
        onTrace,
      });
      setKbActionNotice(
        `Deleted document ${res.document_id} (${res.chunks_deleted} chunks removed).`
      );
      await Promise.all([loadKbDocuments(), loadKb()]);
    } catch (err) {
      setKbActionNotice(formatUserSafeError(err));
    } finally {
      setKbDeletingId("");
    }
  }

  async function loadAdminData() {
    setError("");
    try {
      const [r, p, u, a, rs] = await Promise.all([
        apiRequest("/api/v1/roles", { token, onTrace }),
        apiRequest("/api/v1/permissions", { token, onTrace }),
        apiRequest("/api/v1/users?limit=25", { token, onTrace }),
        apiRequest("/api/v1/audit-logs?limit=20", { token, onTrace }),
        apiRequest("/api/v1/orgs/routing-settings", { token, onTrace }),
      ]);
      setRoles(r);
      setPermissions(p);
      setUsers(u);
      setAuditLogs(a);
      setRoutingSettings(rs);
    } catch (err) {
      setError(`${err.code} (${err.status}): ${err.message}`);
    }
  }

  useEffect(() => {
    if (tab === "inbox") loadTickets();
    if (tab === "billing") loadInvoices();
    if (tab === "kb") {
      checkKbServiceHealth();
      loadKb();
      loadKbDocuments();
    }
    if (tab === "admin") loadAdminData();
  }, [tab, statusFilter, assignmentFilter]);

  useEffect(() => {
    if (tab !== "kb" || !kbActiveJob?.job_id) return;
    const jobStatus = (kbActiveJob.status || "").toLowerCase();
    if (!["queued", "processing"].includes(jobStatus)) return;
    const timer = setTimeout(() => {
      handlePollKbJob(kbActiveJob.job_id);
    }, 800);
    return () => clearTimeout(timer);
  }, [tab, kbActiveJob]);

  async function handleAssignAgent(nextAgentId) {
    if (!selected || submittingAssign) return;
    setSubmittingAssign(true);
    setError("");
    try {
      const updated = await apiRequest(`/api/v1/tickets/${selected.id}/assign`, {
        method: "PATCH",
        token,
        onTrace,
        body: { assigned_agent_id: nextAgentId || null },
      });
      setSelected(updated);
      await loadTickets(updated.id);
    } catch (err) {
      setError(formatUserSafeError(err));
    } finally {
      setSubmittingAssign(false);
    }
  }

  async function handleClaimTicket() {
    if (!selected || submittingAssign) return;
    setSubmittingAssign(true);
    setError("");
    try {
      const updated = await apiRequest(`/api/v1/tickets/${selected.id}/claim`, {
        method: "POST",
        token,
        onTrace,
        body: {},
      });
      setSelected(updated);
      await loadTickets(updated.id);
    } catch (err) {
      setError(formatUserSafeError(err));
    } finally {
      setSubmittingAssign(false);
    }
  }

  async function handleAutoAssign() {
    if (!selected || submittingAssign) return;
    setSubmittingAssign(true);
    setError("");
    try {
      const updated = await apiRequest(`/api/v1/tickets/${selected.id}/auto-assign`, {
        method: "POST",
        token,
        onTrace,
        body: { force: Boolean(selected.assigned_agent_id) },
      });
      setSelected(updated);
      await loadTickets(updated.id);
    } catch (err) {
      setError(formatUserSafeError(err));
    } finally {
      setSubmittingAssign(false);
    }
  }

  async function handleToggleAvailability() {
    if (submittingAvailability) return;
    setSubmittingAvailability(true);
    setError("");
    try {
      const updated = await apiRequest("/api/v1/users/me/availability", {
        method: "PATCH",
        token,
        onTrace,
        body: { is_available: !myAvailable },
      });
      setMyAvailable(updated.is_available);
      await loadAgents();
    } catch (err) {
      setError(formatUserSafeError(err));
    } finally {
      setSubmittingAvailability(false);
    }
  }

  async function handleSaveRoutingSettings(e) {
    e.preventDefault();
    if (!routingSettings || savingRouting) return;
    setSavingRouting(true);
    setError("");
    try {
      const updated = await apiRequest("/api/v1/orgs/routing-settings", {
        method: "PUT",
        token,
        onTrace,
        body: {
          auto_assign_enabled: routingSettings.auto_assign_enabled,
          strategy: routingSettings.strategy,
          assign_on_escalation_only: routingSettings.assign_on_escalation_only,
        },
      });
      setRoutingSettings(updated);
    } catch (err) {
      setError(formatUserSafeError(err));
    } finally {
      setSavingRouting(false);
    }
  }

  async function handleStatusChange(nextStatus) {
    if (!selected || submittingStatus) return;
    const allowed = getAllowedTicketTransitions(selected.status, true);
    if (!allowed.includes(nextStatus)) {
      setError(`CONFLICT (409): Invalid status transition from '${selected.status}' to '${nextStatus}'.`);
      return;
    }
    setSubmittingStatus(true);
    setError("");
    try {
      const updated = await apiRequest(`/api/v1/tickets/${selected.id}/status`, {
        method: "PATCH",
        token,
        onTrace,
        body: { status: nextStatus },
      });
      setSelected(updated);
      await loadTickets(updated.id);
    } catch (err) {
      setError(formatUserSafeError(err));
    } finally {
      setSubmittingStatus(false);
    }
  }

  async function handleSendReply(e) {
    e.preventDefault();
    if (!selected || !replyText.trim() || submittingReply) return;
    setSubmittingReply(true);
    setError("");
    try {
      await apiRequest(`/api/v1/tickets/${selected.id}/messages`, {
        method: "POST",
        token,
        onTrace,
        body: { body: replyText.trim(), sender_type: "support_agent" },
      });
      setReplyText("");
      await openTicket(selected);
    } catch (err) {
      setError(formatUserSafeError(err));
    } finally {
      setSubmittingReply(false);
    }
  }

  async function handleAddNote(e) {
    e.preventDefault();
    if (!selected || !noteText.trim() || submittingNote) return;
    setSubmittingNote(true);
    setError("");
    try {
      await apiRequest(`/api/v1/tickets/${selected.id}/notes`, {
        method: "POST",
        token,
        onTrace,
        body: { note: noteText.trim() },
      });
      setNoteText("");
      await openTicket(selected);
    } catch (err) {
      setError(formatUserSafeError(err));
    } finally {
      setSubmittingNote(false);
    }
  }

  async function handleApproveRefund() {
    if (!invoiceId || submittingBilling) return;
    setSubmittingBilling(true);
    setError("");
    setBillingResult(null);
    try {
      const res = await apiRequest(`/api/v1/invoices/${invoiceId}/approve-refund`, {
        method: "POST",
        token,
        onTrace,
        body: { amount: refundAmount },
      });
      setApprovalToken(res.approval_token);
      setBillingResult(res);
    } catch (err) {
      setError(formatUserSafeError(err));
    } finally {
      setSubmittingBilling(false);
    }
  }

  async function handlePendingHitlDecision(pending, decision) {
    const key = pending.execution_id || pending.job_id || `${pending.invoice_id}:${pending.amount}`;
    if (!pending?.invoice_id || submittingHitlKey) return;
    setSubmittingHitlKey(key);
    setError("");
    setBillingResult(null);
    try {
      const res =
        decision === "approved"
          ? await apiRequest(`/api/v1/invoices/${pending.invoice_id}/approve-refund`, {
            method: "POST",
            token,
            onTrace,
            body: buildApproveRefundBody(pending),
          })
          : await apiRequest(`/api/v1/invoices/${pending.invoice_id}/reject-refund`, {
            method: "POST",
            token,
            onTrace,
            body: buildRejectRefundBody(pending, hitlRejectReason),
          });
      setBillingResult(res);
      if (onHitlResolved) onHitlResolved(key, decision);
      await loadInvoices();
    } catch (err) {
      setError(formatUserSafeError(err));
    } finally {
      setSubmittingHitlKey("");
    }
  }

  async function handleIssueRefund(e) {
    e.preventDefault();
    if (!invoiceId || submittingBilling) return;
    setSubmittingBilling(true);
    setError("");
    setBillingResult(null);
    try {
      const res = await apiRequest(`/api/v1/invoices/${invoiceId}/refund`, {
        method: "POST",
        token,
        onTrace,
        body: {
          amount: refundAmount,
          reason: refundReason,
          idempotency_key: idemKey,
          approval_token: approvalToken.trim() || null,
        },
      });
      setBillingResult(res);
      await loadInvoices();
    } catch (err) {
      setError(formatUserSafeError(err));
    } finally {
      setSubmittingBilling(false);
    }
  }

  return (
    <div className="portal-wrap">
      <div className="subnav">
        <div className="btn-row">
          {[
            ["inbox", "Support Desk Inbox"],
            ["billing", "Invoices & HITL Refunds"],
            ["kb", "Knowledge Base"],
            ...(isAdmin ? [["admin", "Admin: Roles, Users & Audit"]] : []),
          ].map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={`tab-btn ${tab === key ? "active" : ""}`}
              onClick={() => setTab(key)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="btn-row">
          <button
            type="button"
            className={`btn btn-sm ${myAvailable ? "btn-primary" : "btn-ghost"}`}
            disabled={submittingAvailability}
            onClick={handleToggleAvailability}
          >
            {myAvailable ? "Available for Routing" : "Away (Paused)"}
          </button>
          <span className="pill pill-blue">
            Staff Workspace · {user.role} ({brand.name})
          </span>
        </div>
      </div>

      {error && <div className="alert-error">{error}</div>}

      {tab === "inbox" && (
        <div className="desk-three-col">
          {/* Left: Ticket Queue */}
          <div className="panel">
            <div className="panel-head">
              <h3>Ticket Queue ({tickets.length})</h3>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => loadTickets()}
              >
                Refresh
              </button>
            </div>
            <div className="queue-filters">
              <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <option value="">All statuses</option>
                <option value="open">open (escalated)</option>
                <option value="in_progress">in_progress</option>
                <option value="resolved">resolved</option>
                <option value="closed">closed</option>
              </select>
              <select value={assignmentFilter} onChange={(e) => setAssignmentFilter(e.target.value)}>
                <option value="">All assignees</option>
                <option value="mine">My Assigned</option>
                <option value="unassigned">Unassigned Queue</option>
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.full_name} (
                    {a.max_active_tickets
                      ? `${a.active_ticket_count}/${a.max_active_tickets}`
                      : `${a.active_ticket_count} active`}
                    )
                  </option>
                ))}
              </select>
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && loadTickets()}
                placeholder="Search title..."
              />
            </div>

            <div className="list-stack">
              {tickets.length === 0 && <p className="muted">No tickets match the current filter.</p>}
              {tickets.map((t) => {
                const cust = resolveCustomerInfo(t, customersById);
                return (
                  <div
                    key={t.id}
                    role="button"
                    tabIndex={0}
                    className={`ticket-card ${selected?.id === t.id ? "selected" : ""}`}
                    onClick={() => openTicket(t)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        openTicket(t);
                      }
                    }}
                  >
                    <div className="ticket-card-top">
                      <CopyBadge value={t.id} short label="TKT" />
                      <span className="ticket-ts">{formatTimestamp(t.created_at)}</span>
                    </div>
                    <div className="ticket-title">{t.title}</div>
                    <div className="ticket-customer-line">
                      <strong>{cust.name}</strong>
                      {cust.email && <span className="muted"> · {cust.email}</span>}
                    </div>
                    <div className="ticket-meta">
                      <span className={`pill pill-${getStatusTone(t.status)}`}>
                        {formatStatusLabel(t.status)}
                      </span>
                      <span className={`pill pill-${getStatusTone(t.priority)}`}>{t.priority}</span>
                      <span className="pill">{agentLabel(t.assigned_agent_id)}</span>
                      <span>{t.category}</span>
                      <span>{t.channel}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Center: Ticket Thread + Private Notes */}
          <div className="panel">
            {selected ? (() => {
              const selectedCustomer = resolveCustomerInfo(selected, customersById);
              return (
              <>
                <div className="panel-head">
                  <div>
                    <div className="btn-row" style={{ marginBottom: 6 }}>
                      <CopyBadge value={selected.id} label="Ticket ID" />
                      <span className={`pill pill-${getStatusTone(selected.status)}`}>
                        {formatStatusLabel(selected.status)}
                      </span>
                      <span className={`pill pill-${getStatusTone(selected.priority)}`}>
                        {selected.priority}
                      </span>
                    </div>
                    <h3>{selected.title}</h3>
                  </div>
                  <div className="btn-row">
                    <select
                      aria-label="Assign Agent"
                      value={selected.assigned_agent_id || ""}
                      disabled={submittingAssign}
                      onChange={(e) => handleAssignAgent(e.target.value)}
                    >
                      <option value="">-- Unassigned --</option>
                      {agents.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.full_name} (
                          {a.max_active_tickets
                            ? `${a.active_ticket_count}/${a.max_active_tickets}`
                            : `${a.active_ticket_count} active`}
                          {a.is_available ? "" : " · Away"})
                        </option>
                      ))}
                    </select>
                    {!selected.assigned_agent_id && (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={submittingAssign}
                        onClick={handleClaimTicket}
                      >
                        Claim
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={submittingAssign}
                      onClick={handleAutoAssign}
                    >
                      {selected.assigned_agent_id ? "Re-Route Auto" : "Auto-Assign"}
                    </button>
                  </div>
                  <div className="btn-row">
                    {["open", "in_progress", "resolved", "closed"].map((st) => {
                      const allowed = getAllowedTicketTransitions(selected.status, true);
                      const isCurrent = selected.status === st;
                      const isValidNext = allowed.includes(st);
                      return (
                        <button
                          key={st}
                          type="button"
                          disabled={submittingStatus || isCurrent || !isValidNext}
                          title={
                            isCurrent
                              ? "Current status"
                              : isValidNext
                                ? `Transition to ${st}`
                                : `Transition from ${selected.status} to ${st} is not permitted`
                          }
                          className={`btn btn-sm ${isCurrent ? "btn-primary" : "btn-ghost"}`}
                          onClick={() => handleStatusChange(st)}
                        >
                          {st}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="dev-meta-grid">
                  <div className="dev-meta-cell">
                    <span className="dev-meta-label">Customer</span>
                    <div className="dev-meta-value">
                      <strong>{selectedCustomer.name}</strong>
                      {selectedCustomer.email && (
                        <span className="muted"> ({selectedCustomer.email})</span>
                      )}
                    </div>
                    <CopyBadge value={selected.customer_id} label="cust_id" />
                  </div>
                  <div className="dev-meta-cell">
                    <span className="dev-meta-label">Assigned Agent</span>
                    <div className="dev-meta-value">
                      <strong>{agentLabel(selected.assigned_agent_id)}</strong>
                    </div>
                    <CopyBadge value={selected.assigned_agent_id} label="agent_id" />
                  </div>
                  <div className="dev-meta-cell">
                    <span className="dev-meta-label">Scope &amp; Routing</span>
                    <div className="dev-meta-value">
                      <code>{selected.category}</code> · <code>{selected.channel}</code>
                      {selected.product_name ? ` · ${selected.product_name}` : ""}
                    </div>
                    <CopyBadge value={selected.org_id} label="org_id" />
                  </div>
                  <div className="dev-meta-cell">
                    <span className="dev-meta-label">Timestamps &amp; SLA</span>
                    <div className="dev-meta-value">
                      <div>Created: <code>{formatTimestamp(selected.created_at)}</code></div>
                      <div>First Resp: <code>{formatTimestamp(selected.first_response_at)}</code></div>
                      <div>Updated: <code>{formatTimestamp(selected.updated_at)}</code></div>
                      {selected.resolved_at && (
                        <div>Resolved: <code>{formatTimestamp(selected.resolved_at)}</code></div>
                      )}
                    </div>
                  </div>
                </div>

                {selected.resolution && (
                  <div className="dev-meta-cell">
                    <span className="dev-meta-label">Resolution</span>
                    <div className="dev-meta-value">{selected.resolution}</div>
                  </div>
                )}

                <details className="dev-raw-details">
                  <summary>
                    Developer Raw Payload (Ticket + {messages.length} Messages + {notes.length} Notes)
                  </summary>
                  <pre className="code-block">
                    {JSON.stringify(
                      { ticket: selected, customer: selectedCustomer, messages, notes },
                      null,
                      2
                    )}
                  </pre>
                </details>

                <p className="ticket-desc">{selected.description}</p>

                <h4>Customer-Visible Thread (ticket_messages · {messages.length})</h4>
                <div className="thread-box">
                  {messages.length === 0 && (
                    <p className="muted">No messages in ticket_messages yet.</p>
                  )}
                  {messages.map((m) => (
                    <div
                      key={m.id}
                      className={`bubble ${m.sender_type === "support_agent" ? "bubble-user" : "bubble-assistant"
                        }`}
                    >
                      <div className="bubble-meta">
                        <span>{senderLabel(m)}</span>
                        <span>
                          {m.sender_id ? `${m.sender_id.slice(0, 8)} · ` : ""}
                          {formatTimestamp(m.created_at)}
                        </span>
                      </div>
                      <div>{m.body}</div>
                    </div>
                  ))}
                </div>

                <form onSubmit={handleSendReply} className="chat-composer">
                  <input
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder="Official reply to customer (saved in ticket_messages)..."
                  />
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={submittingReply || !replyText.trim()}
                  >
                    {submittingReply ? "Sending..." : "Send Reply"}
                  </button>
                </form>

                <div className="notes-box">
                  <h4>Internal Staff Notes (ticket_notes · {notes.length} · Hidden from Customer)</h4>
                  <div className="notes-list">
                    {notes.length === 0 && <p className="muted">No internal notes yet.</p>}
                    {notes.map((n) => (
                      <div key={n.id} className="note-item">
                        <div className="muted" style={{ fontSize: "0.75rem", marginBottom: 2 }}>
                          author: <code>{n.author_id}</code> · {formatTimestamp(n.created_at)}
                        </div>
                        <div>{n.note}</div>
                      </div>
                    ))}
                  </div>
                  <form onSubmit={handleAddNote} className="chat-composer">
                    <input
                      value={noteText}
                      onChange={(e) => setNoteText(e.target.value)}
                      placeholder="Add private staff whisper..."
                    />
                    <button
                      type="submit"
                      className="btn btn-ghost"
                      disabled={submittingNote || !noteText.trim()}
                    >
                      {submittingNote ? "Saving..." : "Save Note"}
                    </button>
                  </form>
                </div>
              </>
              );
            })() : (
              <p className="muted">Select a ticket from the queue.</p>
            )}
          </div>

          {/* Right: Private Agent AI Copilot */}
          <div className="panel">
            <ChatWidget
              token={token}
              brandName={brand.name}
              orgId={user.org_id}
              userId={user.user_id || user.id}
              mode="copilot"
              boundTicketId={selected?.id || ""}
              canApproveHitl={canApproveHitl}
              onTrace={onTrace}
              onSseEvent={onSseEvent}
              onOpenTicket={(tid) => loadTickets(tid)}
              onUseDraft={(draft) => setReplyText(draft)}
              onHitlRequired={onHitlRequired}
              onHitlResolved={onHitlResolved}
            />
          </div>
        </div>
      )}

      {tab === "billing" && (
        <div className="desk-two-col">
          <div className="panel">
            <div className="panel-head">
              <h3>Org Invoices ({invoices.length})</h3>
              <button type="button" className="btn btn-ghost btn-sm" onClick={loadInvoices}>
                Refresh
              </button>
            </div>
            <div className="list-stack">
              {invoices.map((inv) => {
                const rem = (Number(inv.amount) - Number(inv.refunded_amount)).toFixed(2);
                const invCust = resolveCustomerInfo(inv, customersById);
                return (
                  <div
                    key={inv.id}
                    role="button"
                    tabIndex={0}
                    className={`ticket-card ${invoiceId === inv.id ? "selected" : ""}`}
                    onClick={() => setInvoiceId(inv.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setInvoiceId(inv.id);
                      }
                    }}
                  >
                    <div className="ticket-card-top">
                      <CopyBadge value={inv.id} short label="INV" />
                      <span className="ticket-ts">{formatTimestamp(inv.created_at)}</span>
                    </div>
                    <div className="ticket-title">{inv.product_name}</div>
                    <div className="ticket-customer-line">
                      <strong>{invCust.name}</strong>
                      {invCust.email && <span className="muted"> · {invCust.email}</span>}
                    </div>
                    <div className="ticket-meta">
                      <span className={`pill pill-${getStatusTone(inv.status)}`}>
                        {formatStatusLabel(inv.status)}
                      </span>
                      <span>Total: ${inv.amount}</span>
                      <span>Remaining: ${rem}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="panel">
            <h3>Pending Orchestrator HITL Approvals</h3>
            {pendingHitls.filter((h) => h.status === "pending").length === 0 ? (
              <p className="muted" style={{ marginBottom: 14 }}>
                No pending AI HITL refund requests.
              </p>
            ) : (
              <div className="list-stack" style={{ marginBottom: 16 }}>
                <input
                  value={hitlRejectReason}
                  onChange={(e) => setHitlRejectReason(e.target.value)}
                  placeholder="Rejection reason (min 3 chars)"
                  style={{ marginBottom: 6 }}
                />
                {pendingHitls
                  .filter((h) => h.status === "pending")
                  .map((h) => {
                    const hKey = h.execution_id || h.job_id || `${h.invoice_id}:${h.amount}`;
                    const busy = submittingHitlKey === hKey;
                    return (
                      <div key={hKey} className="notes-box">
                        <div>
                          <strong>${h.amount}</strong> on invoice <code>{h.invoice_id}</code>
                        </div>
                        <div className="muted" style={{ fontSize: "0.82em", margin: "4px 0" }}>
                          mode={h.mode || "?"} · exec={h.execution_id || "none"} · job=
                          {h.job_id || "none"}
                        </div>
                        <div className="btn-row">
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            disabled={busy || Boolean(submittingHitlKey)}
                            onClick={() => handlePendingHitlDecision(h, "approved")}
                          >
                            {busy ? "Processing..." : "Approve & Resume"}
                          </button>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            disabled={
                              busy ||
                              Boolean(submittingHitlKey) ||
                              hitlRejectReason.trim().length < 3
                            }
                            onClick={() => handlePendingHitlDecision(h, "rejected")}
                          >
                            Reject
                          </button>
                        </div>
                      </div>
                    );
                  })}
              </div>
            )}

            <h3>Direct HITL Refund Console (&gt; $100 Requires Admin Token)</h3>
            <form onSubmit={handleIssueRefund} className="stack-form">
              <label>
                Invoice UUID
                <input
                  value={invoiceId}
                  onChange={(e) => setInvoiceId(e.target.value)}
                  required
                />
              </label>
              <div className="btn-row">
                <label style={{ flex: 1 }}>
                  Amount ($)
                  <input
                    value={refundAmount}
                    onChange={(e) => setRefundAmount(e.target.value)}
                    required
                  />
                </label>
                <label style={{ flex: 1 }}>
                  Idempotency Key
                  <div className="btn-row">
                    <input
                      value={idemKey}
                      onChange={(e) => setIdemKey(e.target.value)}
                      required
                    />
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => setIdemKey(newIdemKey())}
                    >
                      New
                    </button>
                  </div>
                </label>
              </div>
              <label>
                Reason
                <input
                  value={refundReason}
                  onChange={(e) => setRefundReason(e.target.value)}
                  required
                />
              </label>
              <label>
                HMAC Approval Token (for refunds &gt; $100)
                <input
                  value={approvalToken}
                  onChange={(e) => setApprovalToken(e.target.value)}
                  placeholder="Mint below, or leave empty to test REQUIRES_APPROVAL"
                />
              </label>
              <div className="btn-row">
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={submittingBilling}
                  onClick={handleApproveRefund}
                >
                  1. Mint Admin Approval Token
                </button>
                <button type="submit" className="btn btn-primary" disabled={submittingBilling}>
                  2. Execute Refund
                </button>
              </div>
            </form>
            {billingResult && (
              <pre className="code-block">{JSON.stringify(billingResult, null, 2)}</pre>
            )}
          </div>
        </div>
      )}

      {tab === "kb" && (
        <div className="desk-two-col">
          <div className="panel">
            <div className="panel-head">
              <h3>Knowledge Base &amp; RAG Service Tester</h3>
              <span className="pill">Tiers: {user.authorized_kb_tiers.join(", ")}</span>
            </div>

            <div className="kb-card" style={{ marginBottom: 12 }}>
              <div className="panel-head">
                <div className="btn-row">
                  <strong>KB / RAG Service Status</strong>
                  {kbRagHealth && (
                    <span
                      className={`pill ${
                        kbRagHealth.healthy
                          ? kbRagHealth.mode === "external_rag"
                            ? "pill-green"
                            : "pill-blue"
                          : "pill-amber"
                      }`}
                    >
                      {kbRagHealth.mode === "external_rag"
                        ? `external rag (${kbRagHealth.status})`
                        : "local db fallback"}
                    </span>
                  )}
                  {typeof kbRagHealth?.latency_ms === "number" && (
                    <span className="pill">{kbRagHealth.latency_ms} ms</span>
                  )}
                </div>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={checkKbServiceHealth}
                  disabled={kbTestingHealth}
                >
                  {kbTestingHealth ? "Checking..." : "Test RAG Health"}
                </button>
              </div>
              <div className="muted" style={{ marginTop: 4, fontSize: "0.84rem" }}>
                {kbRagHealth?.detail || "Click 'Test RAG Health' to verify external rag-builder readiness."}
              </div>
            </div>

            <form onSubmit={loadKb} className="stack-form" style={{ marginBottom: 12 }}>
              <div className="chat-composer">
                <input
                  value={kbQuery}
                  onChange={(e) => setKbQuery(e.target.value)}
                  placeholder="Enter natural-language retrieval query..."
                />
                <button type="submit" className="btn btn-primary" disabled={kbSearching}>
                  {kbSearching ? "Testing..." : "Run Retrieval Test"}
                </button>
              </div>
              <div className="btn-row">
                <select value={kbTier} onChange={(e) => setKbTier(e.target.value)}>
                  <option value="">All authorized tiers</option>
                  <option value="public">public</option>
                  <option value="internal_staff">internal_staff</option>
                  <option value="admin_only">admin_only (RBAC test)</option>
                </select>
                <select
                  value={kbLimit}
                  onChange={(e) => setKbLimit(Number(e.target.value))}
                  title="Max primary hits"
                >
                  <option value={3}>limit: 3</option>
                  <option value={5}>limit: 5</option>
                  <option value={10}>limit: 10</option>
                  <option value={20}>limit: 20</option>
                </select>
                <select
                  value={kbSiblingWindow}
                  onChange={(e) => setKbSiblingWindow(Number(e.target.value))}
                  title="Adjacent chunk expansion window"
                >
                  <option value={0}>siblings: 0</option>
                  <option value={1}>siblings: ±1</option>
                  <option value={2}>siblings: ±2</option>
                  <option value={3}>siblings: ±3</option>
                </select>
              </div>
              <div className="btn-row" style={{ flexWrap: "wrap" }}>
                {[
                  { label: "Refund Policy", query: "refund policy", tier: "" },
                  { label: "SSO / Security", query: "SSO security authentication", tier: "" },
                  { label: "Escalation Rules", query: "escalation SLA", tier: "internal_staff" },
                  { label: "Admin DR (RBAC)", query: "disaster recovery", tier: "admin_only" },
                ].map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => {
                      setKbQuery(preset.query);
                      setKbTier(preset.tier);
                      loadKb(null, { query: preset.query, tier: preset.tier });
                    }}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </form>

            {kbSearchStats && (
              <div className="notice" style={{ marginBottom: 10 }}>
                Returned <strong>{kbSearchStats.total}</strong> chunk(s) (
                {kbSearchStats.primaryCount} primary, {kbSearchStats.siblingCount} sibling) in{" "}
                <strong>{kbSearchStats.elapsedMs} ms</strong> · filter: {kbSearchStats.tier}
              </div>
            )}

            <div className="list-stack">
              {kbResults.length === 0 ? (
                <div className="empty-box">
                  No matching chunks returned. Try another query or upload a document.
                </div>
              ) : (
                kbResults.map((a) => (
                  <div key={a.id} className="kb-card">
                    <div className="panel-head">
                      <span className="ticket-title">
                        {a.title} <span className="pill">{a.access_level}</span>
                      </span>
                      <div className="btn-row">
                        {a.is_sibling && <span className="pill pill-purple">sibling context</span>}
                        {typeof a.similarity_score === "number" && (
                          <span className="pill pill-blue">
                            score: {a.similarity_score.toFixed(3)}
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="muted" style={{ fontSize: "0.78rem", marginBottom: 6 }}>
                      doc: <code>{a.document_id}</code> · chunk #{a.chunk_index}
                    </div>
                    <p className="muted">{a.content}</p>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="panel">
            <div className="panel-head">
              <h3>Documents &amp; PDF Ingestion</h3>
              <button
                type="button"
                className="btn btn-sm"
                onClick={loadKbDocuments}
                disabled={kbLoadingDocs}
              >
                {kbLoadingDocs ? "Refreshing..." : "Refresh"}
              </button>
            </div>

            {kbActionNotice && <div className="notice">{kbActionNotice}</div>}

            {canWriteKb && (
              <form onSubmit={handleKbUpload} className="kb-card" style={{ marginBottom: 12 }}>
                <div className="ticket-title">Upload PDF (RAG Gateway)</div>
                <div className="list-stack" style={{ marginTop: 8 }}>
                  <input
                    id="kb-pdf-file-input"
                    type="file"
                    accept="application/pdf,.pdf"
                    onChange={(e) => setKbUploadFile(e.target.files?.[0] || null)}
                  />
                  <input
                    value={kbUploadTitle}
                    onChange={(e) => setKbUploadTitle(e.target.value)}
                    placeholder="Document title (optional)"
                  />
                  <select
                    value={kbUploadTier}
                    onChange={(e) => setKbUploadTier(e.target.value)}
                  >
                    <option value="public">public</option>
                    <option value="internal_staff">internal_staff</option>
                    <option value="admin_only">admin_only</option>
                  </select>
                  <input
                    value={kbUploadDocId}
                    onChange={(e) => setKbUploadDocId(e.target.value)}
                    placeholder="Replace existing document_id (optional)"
                  />
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={!kbUploadFile || kbUploading}
                  >
                    {kbUploading ? "Uploading PDF..." : "Upload & Ingest PDF"}
                  </button>
                </div>
              </form>
            )}

            {kbActiveJob && (
              <div className="kb-card" style={{ marginBottom: 12 }}>
                <div className="panel-head">
                  <strong>Job: {kbActiveJob.job_id}</strong>
                  <span className="pill">{kbActiveJob.status}</span>
                </div>
                <div className="muted">
                  Doc: <code>{kbActiveJob.document_id}</code> · Chunks: {kbActiveJob.chunks_created}
                </div>
                {kbActiveJob.error_message && (
                  <div className="error-banner">{kbActiveJob.error_message}</div>
                )}
                <div className="btn-row" style={{ marginTop: 8 }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => handlePollKbJob(kbActiveJob.job_id)}
                    disabled={kbPollingJob}
                  >
                    {kbPollingJob ? "Polling..." : "Refresh Job Status"}
                  </button>
                </div>
              </div>
            )}

            <div className="list-stack">
              {kbDocs.length === 0 ? (
                <div className="empty-box">No KB documents found for your authorized tiers.</div>
              ) : (
                kbDocs.map((doc) => (
                  <div key={doc.document_id} className="kb-card">
                    <div className="panel-head">
                      <span className="ticket-title">
                        {doc.title || doc.document_id} <span className="pill">{doc.access_level}</span>
                      </span>
                      <span className="pill">{doc.status}</span>
                    </div>
                    <div className="muted">
                      <code>{doc.document_id}</code> · {doc.chunk_count} chunk(s)
                    </div>
                    <div className="btn-row" style={{ marginTop: 8 }}>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => {
                          const testQuery = (doc.title || doc.document_id || "").trim();
                          setKbQuery(testQuery);
                          setKbTier("");
                          loadKb(null, { query: testQuery, tier: "" });
                        }}
                      >
                        Test Retrieval
                      </button>
                      {canDeleteKb && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => handleDeleteKbDocument(doc.document_id)}
                          disabled={kbDeletingId === doc.document_id}
                        >
                          {kbDeletingId === doc.document_id ? "Deleting..." : "Delete Document"}
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {tab === "admin" && isAdmin && (
        <div className="desk-two-col">
          <div className="panel">
            <h3>Ticket Auto-Routing Settings</h3>
            {routingSettings ? (
              <form onSubmit={handleSaveRoutingSettings} className="kb-card">
                <div className="btn-row">
                  <label>
                    <input
                      type="checkbox"
                      checked={routingSettings.auto_assign_enabled}
                      onChange={(e) =>
                        setRoutingSettings({
                          ...routingSettings,
                          auto_assign_enabled: e.target.checked,
                        })
                      }
                    />{" "}
                    Auto-Assign Enabled
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={routingSettings.assign_on_escalation_only}
                      onChange={(e) =>
                        setRoutingSettings({
                          ...routingSettings,
                          assign_on_escalation_only: e.target.checked,
                        })
                      }
                    />{" "}
                    Escalation Only
                  </label>
                  <select
                    value={routingSettings.strategy}
                    onChange={(e) =>
                      setRoutingSettings({ ...routingSettings, strategy: e.target.value })
                    }
                  >
                    <option value="round_robin">round_robin</option>
                    <option value="least_loaded">least_loaded</option>
                  </select>
                  <button type="submit" className="btn btn-primary btn-sm" disabled={savingRouting}>
                    {savingRouting ? "Saving..." : "Save Routing"}
                  </button>
                </div>
              </form>
            ) : (
              <p className="muted">Loading routing settings...</p>
            )}

            <h3>Dynamic Roles ({roles.length}) & Permissions ({permissions.length})</h3>
            <div className="list-stack">
              {roles.map((r) => (
                <div key={r.id} className="kb-card">
                  <div className="ticket-title">
                    {r.name} {r.is_system && <span className="pill">system</span>}
                  </div>
                  <div className="muted">
                    <code>{r.permissions.join(", ")}</code>
                  </div>
                </div>
              ))}
            </div>

            <h3>Org Users ({users.length})</h3>
            <div className="list-stack">
              {users.map((u) => (
                <div key={u.id} className="kb-card">
                  <div className="ticket-title">
                    {u.full_name} ({u.email}){" "}
                    <span className="pill">{u.is_active ? "active" : "disabled"}</span>
                  </div>
                  <div className="btn-row" style={{ marginTop: 4 }}>
                    <CopyBadge value={u.id} label="user_id" />
                    {u.customer_id && <CopyBadge value={u.customer_id} label="customer_id" />}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="panel">
            <div className="panel-head">
              <h3>Immutable Audit Logs ({auditLogs.length})</h3>
              <button type="button" className="btn btn-ghost btn-sm" onClick={loadAdminData}>
                Refresh
              </button>
            </div>
            <div className="list-stack">
              {auditLogs.map((log) => (
                <div key={log.id} className="kb-card">
                  <div className="ticket-title">
                    <span className="pill pill-blue">{log.action}</span>{" "}
                    <code>{log.resource_type}</code>{" "}
                    <span className="ticket-ts">{formatTimestamp(log.created_at)}</span>
                  </div>
                  <div className="btn-row" style={{ margin: "4px 0" }}>
                    <CopyBadge value={log.id} short label="audit" />
                    {log.actor_id && <CopyBadge value={log.actor_id} short label="actor" />}
                    {log.resource_id && <CopyBadge value={log.resource_id} short label="resource" />}
                  </div>
                  <pre className="code-block">{JSON.stringify(log.details, null, 2)}</pre>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
