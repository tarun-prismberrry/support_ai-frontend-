"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { apiRequest, buildPaginationQuery } from "../lib/api";
import {
  EMPTY_PAGE_STATE,
  buildApproveRefundBody,
  buildCustomerMap,
  buildOrgDomainConfigUpdateBody,
  buildRejectRefundBody,
  formatCsvList,
  formatTimestamp,
  formatUserSafeError,
  getAllowedTicketTransitions,
  hasOrgSettingsWritePermission,
  resolveCustomerInfo,
  toPaginatedState,
} from "../lib/supportHelpers";
import ChatWidget from "./ChatWidget";
import CopyBadge from "./CopyBadge";
import PaginationControls from "./PaginationControls";
import {
  Icon,
  PriorityFlag,
  StatusPill,
  avatarToneClass,
  formatRelativeAge,
  getInitials,
} from "./Icons";

function newIdemKey() {
  return `ui-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function escapeCsvCell(val) {
  let s = String(val ?? "");
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  return `"${s.replace(/"/g, '""')}"`;
}

const ACCEPTED_KB_FORMATS = ".pdf,.docx,.html,.htm,.csv,.xlsx,.xls,.txt,.md";

export default function AgentPortal({
  token,
  user,
  brand,
  onTrace,
  onSseEvent,
  pendingHitls = [],
  onHitlRequired = null,
  onHitlResolved = null,
  activeTab: controlledTab,
  onTabChange,
  onAvailabilityChange = null,
}) {
  const isAdmin =
    user.permissions.includes("*") || user.permissions.includes("role.manage");
  const canManageOrgSettings =
    isAdmin || hasOrgSettingsWritePermission(user);
  const canApproveHitl =
    user.permissions.includes("*") || user.permissions.includes("refund.approve");
  const canWriteKb =
    isAdmin || user.permissions.includes("kb.write");
  const canDeleteKb =
    isAdmin || user.permissions.includes("kb.delete");

  const [internalTab, setInternalTab] = useState("inbox");
  const tab = controlledTab ?? internalTab;
  const setTab = (next) => {
    if (onTabChange) onTabChange(next);
    else setInternalTab(next);
  };

  // Inbox state
  const [ticketPage, setTicketPage] = useState(EMPTY_PAGE_STATE);
  const [loadingTickets, setLoadingTickets] = useState(false);
  const [agents, setAgents] = useState([]);
  const [customersById, setCustomersById] = useState({});
  const [statusFilter, setStatusFilter] = useState("");
  const [priorityFilter, setPriorityFilter] = useState("");
  const [assignmentFilter, setAssignmentFilter] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [selected, setSelected] = useState(null);
  const [mobileShowThread, setMobileShowThread] = useState(false);
  const [messagePage, setMessagePage] = useState(EMPTY_PAGE_STATE);
  const [notePage, setNotePage] = useState(EMPTY_PAGE_STATE);
  const [composerMode, setComposerMode] = useState("reply");
  const [replyText, setReplyText] = useState("");
  const [noteText, setNoteText] = useState("");
  const [submittingAssign, setSubmittingAssign] = useState(false);
  const [showFiltersModal, setShowFiltersModal] = useState(false);
  const [showDetailsModal, setShowDetailsModal] = useState(false);
  const [showCopilotModal, setShowCopilotModal] = useState(false);

  // Billing state
  const [invoicePage, setInvoicePage] = useState(EMPTY_PAGE_STATE);
  const [loadingInvoices, setLoadingInvoices] = useState(false);
  const [invoiceId, setInvoiceId] = useState("");
  const [refundAmount, setRefundAmount] = useState("150.00");
  const [refundReason, setRefundReason] = useState("Service outage credit");
  const [idemKey, setIdemKey] = useState(newIdemKey);
  const [approvalToken, setApprovalToken] = useState("");
  const [billingResult, setBillingResult] = useState(null);

  // KB state
  const [kbQuery, setKbQuery] = useState("");
  const [kbTier, setKbTier] = useState("");
  const [kbResults, setKbResults] = useState([]);
  const [kbDocPage, setKbDocPage] = useState(EMPTY_PAGE_STATE);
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

  // Settings / Admin state
  const [settingsSection, setSettingsSection] = useState("routing");
  const [roles, setRoles] = useState([]);
  const [permissions, setPermissions] = useState([]);
  const [usersPage, setUsersPage] = useState(EMPTY_PAGE_STATE);
  const [auditPage, setAuditPage] = useState(EMPTY_PAGE_STATE);
  const [loadingUsers, setLoadingUsers] = useState(false);
  const [loadingAudits, setLoadingAudits] = useState(false);

  const tickets = ticketPage.items;
  const messages = messagePage.items;
  const notes = notePage.items;
  const invoices = invoicePage.items;
  const kbDocs = kbDocPage.items;
  const users = usersPage.items;
  const auditLogs = auditPage.items;
  const [routingSettings, setRoutingSettings] = useState(null);
  const [savingRouting, setSavingRouting] = useState(false);
  const [routingNotice, setRoutingNotice] = useState("");
  const [domainForm, setDomainForm] = useState(null);
  const [savingDomain, setSavingDomain] = useState(false);
  const [domainNotice, setDomainNotice] = useState("");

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

  async function loadAgents() {
    try {
      const list = await apiRequest("/api/v1/users/agents", { token, onTrace });
      setAgents(list);
      const me = list.find((a) => a.id === myUserId);
      if (me && onAvailabilityChange) onAvailabilityChange(me.is_available);
    } catch {
      // Non-blocking
    }
  }

  async function loadCustomers() {
    try {
      const res = await apiRequest("/api/v1/customers?page_size=50", { token, onTrace });
      setCustomersById((prev) => ({ ...prev, ...buildCustomerMap(res) }));
    } catch {
      // Non-blocking
    }
  }

  async function loadTickets(
    selectId = null,
    keepMobileQueue = false,
    { cursor = null, direction = null, pageSize = ticketPage.pageSize } = {}
  ) {
    setError("");
    setLoadingTickets(true);
    try {
      const qs = buildPaginationQuery({
        page_size: pageSize,
        cursor: cursor || undefined,
        status: statusFilter || undefined,
        unassigned: assignmentFilter === "unassigned" ? true : undefined,
        assigned_agent_id:
          assignmentFilter === "mine" && myUserId
            ? myUserId
            : assignmentFilter && assignmentFilter !== "unassigned" && assignmentFilter !== "mine"
              ? assignmentFilter
              : undefined,
        query: searchQuery.trim() || undefined,
      });
      const [res] = await Promise.all([
        apiRequest(`/api/v1/tickets${qs}`, { token, onTrace }),
        loadAgents(),
        loadCustomers(),
      ]);
      const nextState = toPaginatedState(res, ticketPage, direction, pageSize);
      setTicketPage(nextState);
      const rows = nextState.items;
      const target = selectId || selected?.id;
      const found = target ? rows.find((r) => r.id === target) : rows[0];
      if (found) {
        await openTicket(found, !keepMobileQueue && Boolean(selectId));
      } else {
        setSelected(null);
      }
    } catch (err) {
      setError(formatUserSafeError(err));
    } finally {
      setLoadingTickets(false);
    }
  }

  async function openTicket(ticket, showMobile = true) {
    setSelected(ticket);
    if (showMobile) setMobileShowThread(true);
    setError("");
    try {
      const [msgs, nts, custDetail] = await Promise.all([
        apiRequest(`/api/v1/tickets/${ticket.id}/messages?page_size=25`, { token, onTrace }),
        apiRequest(`/api/v1/tickets/${ticket.id}/notes?page_size=25`, { token, onTrace }),
        ticket.customer_id && !customersById[ticket.customer_id]
          ? apiRequest(`/api/v1/customers/${ticket.customer_id}`, { token, onTrace }).catch(() => null)
          : Promise.resolve(null),
      ]);
      if (custDetail?.id) {
        setCustomersById((prev) => ({ ...prev, [custDetail.id]: custDetail }));
      }
      setMessagePage(toPaginatedState(msgs, EMPTY_PAGE_STATE, null, 25));
      setNotePage(toPaginatedState(nts, EMPTY_PAGE_STATE, null, 25));
    } catch (err) {
      setError(formatUserSafeError(err));
    }
  }

  async function loadInvoices({ cursor = null, direction = null, pageSize = invoicePage.pageSize } = {}) {
    setError("");
    setLoadingInvoices(true);
    try {
      const qs = buildPaginationQuery({ page_size: pageSize, cursor: cursor || undefined });
      const [res] = await Promise.all([
        apiRequest(`/api/v1/invoices${qs}`, { token, onTrace }),
        loadCustomers(),
      ]);
      const nextState = toPaginatedState(res, invoicePage, direction, pageSize);
      setInvoicePage(nextState);
      if (nextState.items.length > 0 && !invoiceId) setInvoiceId(nextState.items[0].id);
    } catch (err) {
      setError(formatUserSafeError(err));
    } finally {
      setLoadingInvoices(false);
    }
  }

  async function loadKb(e) {
    if (e) e.preventDefault();
    setError("");
    const trimmed = kbQuery.trim();
    if (!trimmed) {
      setKbResults([]);
      return;
    }
    try {
      const res = await apiRequest("/api/v1/kb/search", {
        method: "POST",
        token,
        onTrace,
        body: {
          query: trimmed,
          access_level: kbTier || null,
          limit: 15,
        },
      });
      setKbResults(res.results || []);
    } catch (err) {
      setKbResults([]);
      setError(formatUserSafeError(err));
    }
  }

  async function loadKbDocuments({ cursor = null, direction = null, pageSize = kbDocPage.pageSize } = {}) {
    setKbLoadingDocs(true);
    try {
      const qs = buildPaginationQuery({ page_size: pageSize, cursor: cursor || undefined });
      const docs = await apiRequest(`/api/v1/kb/documents${qs}`, {
        token,
        onTrace,
      });
      setKbDocPage(toPaginatedState(docs, kbDocPage, direction, pageSize));
    } catch (err) {
      setKbDocPage(EMPTY_PAGE_STATE);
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
        `Queued ingestion job ${job.job_id} (${job.status}) for document ${job.document_id}.`
      );
      setKbUploadFile(null);
      setKbUploadTitle("");
      setKbUploadDocId("");
      const fileInput = document.getElementById("kb-doc-file-input");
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

  function toDomainForm(cfg) {
    return {
      business_domain: cfg?.business_domain || "customer_support",
      organization_description: cfg?.organization_description || "",
      supported_products_text: formatCsvList(cfg?.supported_products || []),
      supported_services_text: formatCsvList(cfg?.supported_services || []),
      allowed_support_topics_text: formatCsvList(cfg?.allowed_support_topics || []),
      supported_integrations_text: formatCsvList(cfg?.supported_integrations || []),
      customer_refusal_message: cfg?.customer_refusal_message || "",
      staff_refusal_message: cfg?.staff_refusal_message || "",
    };
  }

  async function loadUsersPage({ cursor = null, direction = null } = {}) {
    if (!isAdmin) return;
    setLoadingUsers(true);
    try {
      const qs = buildPaginationQuery({ page_size: 20, cursor: cursor || undefined });
      const res = await apiRequest(`/api/v1/users${qs}`, { token, onTrace });
      setUsersPage(toPaginatedState(res, usersPage, direction, 20));
    } catch (err) {
      setError(formatUserSafeError(err));
    } finally {
      setLoadingUsers(false);
    }
  }

  async function loadAuditPage({ cursor = null, direction = null } = {}) {
    if (!isAdmin) return;
    setLoadingAudits(true);
    try {
      const qs = buildPaginationQuery({ page_size: 20, cursor: cursor || undefined });
      const res = await apiRequest(`/api/v1/audit-logs${qs}`, { token, onTrace });
      setAuditPage(toPaginatedState(res, auditPage, direction, 20));
    } catch (err) {
      setError(formatUserSafeError(err));
    } finally {
      setLoadingAudits(false);
    }
  }

  async function loadAdminData() {
    setError("");
    setDomainNotice("");
    setRoutingNotice("");
    try {
      const [r, p, u, a, rs, dc] = await Promise.all([
        isAdmin ? apiRequest("/api/v1/roles", { token, onTrace }) : Promise.resolve([]),
        isAdmin ? apiRequest("/api/v1/permissions", { token, onTrace }) : Promise.resolve([]),
        isAdmin ? apiRequest("/api/v1/users?page_size=20", { token, onTrace }) : Promise.resolve([]),
        isAdmin ? apiRequest("/api/v1/audit-logs?page_size=20", { token, onTrace }) : Promise.resolve([]),
        canManageOrgSettings
          ? apiRequest("/api/v1/orgs/routing-settings", { token, onTrace })
          : Promise.resolve(null),
        canManageOrgSettings
          ? apiRequest("/api/v1/orgs/domain-config", { token, onTrace })
          : Promise.resolve(null),
      ]);
      setRoles(r);
      setPermissions(p);
      setUsersPage(toPaginatedState(u, EMPTY_PAGE_STATE, null, 20));
      setAuditPage(toPaginatedState(a, EMPTY_PAGE_STATE, null, 20));
      setRoutingSettings(rs);
      setDomainForm(dc ? toDomainForm(dc) : null);
    } catch (err) {
      setError(formatUserSafeError(err));
    }
  }

  useEffect(() => {
    if (tab === "inbox" || tab === "tickets") loadTickets(null, true);
    if (tab === "billing") loadInvoices();
    if (tab === "kb") {
      loadKb();
      loadKbDocuments();
    }
    if (tab === "admin") loadAdminData();
  }, [tab, statusFilter, assignmentFilter]);

  const filteredTickets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tickets.filter((t) => {
      if (priorityFilter && t.priority !== priorityFilter) return false;
      if (q) {
        const cust = resolveCustomerInfo(t, customersById);
        const hay = `${t.title} ${t.id} ${t.category} ${cust.name} ${cust.email || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [tickets, priorityFilter, searchQuery, customersById]);

  const timelineItems = useMemo(() => {
    const combined = [
      ...messages.map((m) => ({
        kind: "message",
        id: `m-${m.id}`,
        created_at: m.created_at,
        sender_type: m.sender_type,
        sender_id: m.sender_id,
        body: m.body,
      })),
      ...notes.map((n) => ({
        kind: "note",
        id: `n-${n.id}`,
        created_at: n.created_at,
        author_id: n.author_id,
        body: n.note,
      })),
    ];
    return combined.sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
  }, [messages, notes]);

  function handleExportCsv() {
    const headers = ["Ticket ID", "Title", "Customer", "Email", "Status", "Priority", "Category", "Assignee", "Created At"];
    const lines = [
      headers.map(escapeCsvCell).join(","),
      ...filteredTickets.map((t) => {
        const cust = resolveCustomerInfo(t, customersById);
        return [
          t.id,
          t.title,
          cust.name,
          cust.email || "",
          t.status,
          t.priority,
          t.category,
          agentLabel(t.assigned_agent_id),
          t.created_at || "",
        ]
          .map(escapeCsvCell)
          .join(",");
      }),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `tickets-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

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

  async function handleSaveRoutingSettings(e) {
    e.preventDefault();
    if (!routingSettings || savingRouting) return;
    setSavingRouting(true);
    setError("");
    setRoutingNotice("");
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
      setRoutingNotice("Routing settings saved.");
    } catch (err) {
      setError(formatUserSafeError(err));
    } finally {
      setSavingRouting(false);
    }
  }

  async function handleSaveDomainConfig(e) {
    e.preventDefault();
    if (!domainForm || savingDomain) return;
    setSavingDomain(true);
    setError("");
    setDomainNotice("");
    try {
      const updated = await apiRequest("/api/v1/orgs/domain-config", {
        method: "PUT",
        token,
        onTrace,
        body: buildOrgDomainConfigUpdateBody(domainForm),
      });
      setDomainForm(toDomainForm(updated));
      setDomainNotice("AI scope guardrail settings saved for this organization.");
    } catch (err) {
      setError(formatUserSafeError(err));
    } finally {
      setSavingDomain(false);
    }
  }

  async function handleStatusChange(nextStatus) {
    if (!selected || submittingStatus || nextStatus === selected.status) return;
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

  async function handleComposerSubmit(e) {
    e?.preventDefault();
    if (!selected) return;
    if (composerMode === "reply") {
      if (!replyText.trim() || submittingReply) return;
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
    } else {
      if (!noteText.trim() || submittingNote) return;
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

  const selectedInvoice =
    invoices.find((inv) => inv.id === invoiceId) || invoices[0] || null;

  const activePendingHitls = pendingHitls.filter((h) => h.status === "pending");

  const copilotElement = (onCloseModal = null) => (
    <ChatWidget
      token={token}
      brandName={brand.name}
      orgId={user.org_id}
      userId={myUserId}
      userName={user.full_name}
      mode="copilot"
      boundTicketId={selected?.id || ""}
      canApproveHitl={canApproveHitl}
      isStaff
      onTrace={onTrace}
      onSseEvent={onSseEvent}
      onOpenTicket={(tid) => loadTickets(tid)}
      onUseDraft={(draft) => {
        setReplyText(draft);
        setComposerMode("reply");
        if (onCloseModal) onCloseModal();
      }}
      onHitlRequired={onHitlRequired}
      onHitlResolved={onHitlResolved}
      onCloseModal={onCloseModal}
    />
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
      {error && (
        <div className="alert-error">
          <span>{error}</span>
          <button
            type="button"
            className="ico"
            aria-label="Dismiss error"
            onClick={() => setError("")}
          >
            <Icon name="x" size={15} />
          </button>
        </div>
      )}

      {/* ---------------- INBOX (3-COLUMN DESK) ---------------- */}
      {tab === "inbox" && (
        <div className={`desk ${mobileShowThread ? "single" : ""}`}>
          {/* Left Queue */}
          <aside className="queue">
            <div className="qhead">
              <div className="apart">
                <div className="flex">
                  <h2>Inbox</h2>
                  <span className="count">{filteredTickets.length}</span>
                </div>
                <div className="line">
                  <button
                    type="button"
                    className="ico"
                    title="Refresh queue"
                    aria-label="Refresh queue"
                    onClick={() => loadTickets()}
                  >
                    <Icon name="refresh" size={16} />
                  </button>
                  <button
                    type="button"
                    className="ico"
                    title="Filter queue"
                    aria-label="Filter queue"
                    onClick={() => setShowFiltersModal(true)}
                  >
                    <Icon name="sliders" size={16} />
                  </button>
                </div>
              </div>
              <label className="field">
                <Icon name="search" size={16} />
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && loadTickets()}
                  placeholder="Search queue..."
                />
              </label>
              <div className="tabs">
                {[
                  ["", "All"],
                  ["mine", "Mine"],
                  ["unassigned", "Unassigned"],
                ].map(([val, label]) => (
                  <button
                    key={label}
                    type="button"
                    className={assignmentFilter === val ? "active" : ""}
                    onClick={() => setAssignmentFilter(val)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="scroll grow">
              {filteredTickets.length === 0 ? (
                <div className="empty">
                  <Icon name="inbox" size={26} />
                  <strong>No matching tickets</strong>
                  <span>Adjust search or queue filters.</span>
                </div>
              ) : (
                filteredTickets.map((t) => {
                  const cust = resolveCustomerInfo(t, customersById);
                  return (
                    <button
                      key={t.id}
                      type="button"
                      className={`ticket ${selected?.id === t.id ? "active" : ""}`}
                      onClick={() => openTicket(t, true)}
                    >
                      <div className="apart" style={{ gap: 8 }}>
                        <div className="flex sp">
                          <span className={`avatar ${avatarToneClass(t.customer_id || cust.name)}`}>
                            {getInitials(cust.name)}
                          </span>
                          <span className="who clip">{cust.name}</span>
                        </div>
                        <small>{formatRelativeAge(t.created_at)}</small>
                      </div>
                      <span className="subject">{t.title}</span>
                      <div className="apart wrap" style={{ gap: 6 }}>
                        <div className="line">
                          <StatusPill status={t.status} />
                          <PriorityFlag priority={t.priority} />
                        </div>
                        <small>#{t.id.slice(0, 8)}</small>
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            {(ticketPage.hasPrevious || ticketPage.hasNext) && (
              <div style={{ padding: "0 10px 8px" }}>
                <PaginationControls
                  compact
                  totalCount={ticketPage.totalCount}
                  returnedCount={tickets.length}
                  rangeStart={ticketPage.rangeStart}
                  rangeEnd={ticketPage.rangeEnd}
                  hasNext={ticketPage.hasNext}
                  hasPrevious={ticketPage.hasPrevious}
                  loading={loadingTickets}
                  onPrevious={() =>
                    loadTickets(null, true, { cursor: ticketPage.previousCursor, direction: "prev" })
                  }
                  onNext={() =>
                    loadTickets(null, true, { cursor: ticketPage.nextCursor, direction: "next" })
                  }
                />
              </div>
            )}

            <button
              type="button"
              className="qfoot"
              onClick={() => setTab("tickets")}
            >
              <span>View all tickets</span>
              <Icon name="chevronRight" size={16} />
            </button>
          </aside>

          {/* Center Thread */}
          <section className="thread">
            {selected ? (() => {
              const selectedCustomer = resolveCustomerInfo(selected, customersById);
              const allowedNext = getAllowedTicketTransitions(selected.status, true);
              const statusOptions = Array.from(new Set([selected.status, ...allowedNext]));
              return (
                <>
                  <div className="thead">
                    <div className="apart wrap" style={{ gap: 10 }}>
                      <div className="flex">
                        <button
                          type="button"
                          className="ico mob"
                          aria-label="Back to queue"
                          onClick={() => setMobileShowThread(false)}
                        >
                          <Icon name="chevronLeft" size={18} />
                        </button>
                        <CopyBadge value={selected.id} short label="#" />
                        <select
                          aria-label="Ticket status"
                          value={selected.status}
                          disabled={submittingStatus}
                          style={{ minHeight: 30, padding: "2px 26px 2px 10px", fontSize: "0.82rem" }}
                          onChange={(e) => handleStatusChange(e.target.value)}
                        >
                          {statusOptions.map((st) => (
                            <option key={st} value={st}>
                              {st.replace(/_/g, " ")}
                            </option>
                          ))}
                        </select>
                        <PriorityFlag priority={selected.priority} />
                      </div>

                      <div className="tools">
                        <select
                          aria-label="Assign Agent"
                          value={selected.assigned_agent_id || ""}
                          disabled={submittingAssign}
                          style={{ minHeight: 30, padding: "2px 26px 2px 10px", fontSize: "0.82rem", maxWidth: 165 }}
                          onChange={(e) => handleAssignAgent(e.target.value)}
                        >
                          <option value="">Unassigned</option>
                          {agents.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.full_name}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className="btn purple btn-sm narrow"
                          onClick={() => setShowCopilotModal(true)}
                        >
                          <Icon name="sparkles" size={14} />
                          Copilot
                        </button>
                        <button
                          type="button"
                          className="ico"
                          title="Ticket details & routing"
                          aria-label="Ticket details"
                          onClick={() => setShowDetailsModal(true)}
                        >
                          <Icon name="ellipsis" size={17} />
                        </button>
                      </div>
                    </div>

                    <h1>{selected.title}</h1>

                    <div className="agentmeta wrap">
                      <span className={`avatar tiny ${avatarToneClass(selected.customer_id || selectedCustomer.name)}`}>
                        {getInitials(selectedCustomer.name)}
                      </span>
                      <b className="sm">{selectedCustomer.name}</b>
                      {selectedCustomer.email && <small>{selectedCustomer.email}</small>}
                      <span className="ref">
                        · {selected.category} · {selected.channel}
                        {selected.product_name ? ` · ${selected.product_name}` : ""}
                      </span>
                    </div>
                  </div>

                  <div className="timeline scroll">
                    {selected.description && (
                      <div className="msg">
                        <span className={`avatar ${avatarToneClass(selected.customer_id || selectedCustomer.name)}`}>
                          {getInitials(selectedCustomer.name)}
                        </span>
                        <div className="sp">
                          <div className="flex msgtop">
                            <b>{selectedCustomer.name}</b>
                            <span className="tag">Issue</span>
                            <small>{formatTimestamp(selected.created_at)}</small>
                          </div>
                          <p>{selected.description}</p>
                        </div>
                      </div>
                    )}

                    {selected.resolution && (
                      <div className="notice-ok" style={{ maxWidth: 820, margin: "0 auto 18px" }}>
                        <strong>Resolution:</strong> {selected.resolution}
                      </div>
                    )}

                    <div className="day">
                      Activity ({messages.length} messages · {notes.length} private notes)
                    </div>

                    {timelineItems.length === 0 && (
                      <p className="muted" style={{ textAlign: "center", padding: "12px 0" }}>
                        No replies or internal notes yet.
                      </p>
                    )}

                    {timelineItems.map((item) => {
                      if (item.kind === "note") {
                        const author = agents.find((a) => a.id === item.author_id);
                        const name = author?.full_name || "Staff member";
                        return (
                          <div key={item.id} className="msg note">
                            <span className={`avatar ${avatarToneClass(item.author_id || name)}`}>
                              {getInitials(name)}
                            </span>
                            <div className="sp">
                              <div className="flex msgtop">
                                <b>{name}</b>
                                <span className="pill progress">
                                  <Icon name="lockKey" size={12} />
                                  Private note
                                </span>
                                <small>{formatTimestamp(item.created_at)}</small>
                              </div>
                              <p>{item.body}</p>
                            </div>
                          </div>
                        );
                      }

                      const isCustomer = item.sender_type === "customer";
                      const staffMatch = agents.find((a) => a.id === item.sender_id);
                      const senderName = isCustomer
                        ? selectedCustomer.name
                        : staffMatch?.full_name || item.sender_type;

                      return (
                        <div key={item.id} className={`msg ${isCustomer ? "" : "me"}`}>
                          <span className={`avatar ${isCustomer ? avatarToneClass(selected.customer_id || senderName) : ""}`}>
                            {getInitials(senderName)}
                          </span>
                          <div className="sp">
                            <div className="flex msgtop">
                              <b>{senderName}</b>
                              {!isCustomer && <span className="tag">Support</span>}
                              <small>{formatTimestamp(item.created_at)}</small>
                            </div>
                            <p>{item.body}</p>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <form onSubmit={handleComposerSubmit} className="compose">
                    <div className={`editor ${composerMode === "note" ? "note" : ""}`}>
                      <div className="modes">
                        <button
                          type="button"
                          className={composerMode === "reply" ? "active" : ""}
                          onClick={() => setComposerMode("reply")}
                        >
                          <Icon name="reply" size={14} />
                          Reply
                        </button>
                        <button
                          type="button"
                          className={composerMode === "note" ? "active" : ""}
                          onClick={() => setComposerMode("note")}
                        >
                          <Icon name="lockKey" size={14} />
                          Private note
                        </button>
                      </div>
                      <textarea
                        value={composerMode === "reply" ? replyText : noteText}
                        onChange={(e) =>
                          composerMode === "reply"
                            ? setReplyText(e.target.value)
                            : setNoteText(e.target.value)
                        }
                        onKeyDown={(e) => {
                          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                            handleComposerSubmit(e);
                          }
                        }}
                        placeholder={
                          composerMode === "reply"
                            ? `Reply to ${selectedCustomer.name} (visible to customer)...`
                            : "Add a private internal note (hidden from customer)..."
                        }
                      />
                      <div className="apart toolbar">
                        <small>
                          {composerMode === "reply"
                            ? "Visible to customer · Ctrl/⌘+Enter"
                            : "Internal only · Ctrl/⌘+Enter"}
                        </small>
                        <button
                          type="submit"
                          className={`btn btn-sm ${composerMode === "reply" ? "primary" : ""}`}
                          disabled={
                            composerMode === "reply"
                              ? submittingReply || !replyText.trim()
                              : submittingNote || !noteText.trim()
                          }
                        >
                          <Icon name={composerMode === "reply" ? "send" : "lockKey"} size={14} />
                          {composerMode === "reply"
                            ? submittingReply ? "Sending..." : "Send reply"
                            : submittingNote ? "Saving..." : "Save note"}
                        </button>
                      </div>
                    </div>
                  </form>
                </>
              );
            })() : (
              <div className="empty grow">
                <Icon name="inbox" size={32} />
                <strong>Select a ticket</strong>
                <span>Pick a conversation from the queue to reply or add private notes.</span>
              </div>
            )}
          </section>

          {/* Right Private Copilot */}
          <aside className="copilot">{copilotElement()}</aside>
        </div>
      )}

      {/* ---------------- ALL TICKETS TABLE ---------------- */}
      {tab === "tickets" && (
        <div className="page">
          <div className="box">
            <div className="apart wrap head" style={{ gap: 12 }}>
              <div>
                <h1>Tickets</h1>
                <p className="quiet">
                  {priorityFilter
                    ? `${filteredTickets.length} matching on this page`
                    : typeof ticketPage.totalCount === "number"
                      ? `${ticketPage.totalCount} records in your organization`
                      : `${ticketPage.rangeStart}–${ticketPage.rangeEnd}+ records in your organization`}
                </p>
              </div>
              <div className="line">
                <Link href="/tickets" className="btn btn-sm">
                  Full workspace
                </Link>
                <button type="button" className="btn" onClick={handleExportCsv}>
                  <Icon name="download" size={15} />
                  Export CSV
                </button>
                <button type="button" className="btn" onClick={() => loadTickets(null, true)}>
                  <Icon name="refresh" size={15} />
                  Refresh
                </button>
              </div>
            </div>

            <div className="panel">
              <div className="flex wrap filters">
                <label className="field">
                  <Icon name="search" size={16} />
                  <input
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search title, customer, or ID..."
                  />
                </label>
                <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                  <option value="">All statuses</option>
                  <option value="open">Open</option>
                  <option value="in_progress">In progress</option>
                  <option value="resolved">Resolved</option>
                  <option value="closed">Closed</option>
                </select>
                <select value={priorityFilter} onChange={(e) => setPriorityFilter(e.target.value)}>
                  <option value="">All priorities</option>
                  <option value="high">High</option>
                  <option value="medium">Medium</option>
                  <option value="low">Low</option>
                </select>
                <select value={assignmentFilter} onChange={(e) => setAssignmentFilter(e.target.value)}>
                  <option value="">All assignees</option>
                  <option value="mine">Assigned to me</option>
                  <option value="unassigned">Unassigned</option>
                </select>
                {(searchQuery || statusFilter || priorityFilter || assignmentFilter) && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => {
                      setSearchQuery("");
                      setStatusFilter("");
                      setPriorityFilter("");
                      setAssignmentFilter("");
                    }}
                  >
                    Reset
                  </button>
                )}
              </div>

              <div className="listrow headrow">
                <span>Ticket</span>
                <span>Customer</span>
                <span>Status</span>
                <span>Priority</span>
                <span>Assignee</span>
              </div>

              {filteredTickets.length === 0 ? (
                <div className="empty">
                  <Icon name="ticket" size={26} />
                  <strong>No tickets matched</strong>
                  <span>Clear filters to view all accessible tickets.</span>
                </div>
              ) : (
                filteredTickets.map((t) => {
                  const cust = resolveCustomerInfo(t, customersById);
                  return (
                    <button
                      key={t.id}
                      type="button"
                      className="listrow"
                      onClick={() => {
                        setTab("inbox");
                        openTicket(t, true);
                      }}
                    >
                      <span className="topic">
                        <strong className="sm">{t.title}</strong>
                        <small>#{t.id.slice(0, 8)} · {t.category} · {formatRelativeAge(t.created_at)}</small>
                      </span>
                      <span className="sm clip">{cust.name}</span>
                      <span><StatusPill status={t.status} /></span>
                      <span><PriorityFlag priority={t.priority} /></span>
                      <small className="clip">{agentLabel(t.assigned_agent_id)}</small>
                    </button>
                  );
                })
              )}
            </div>

            {(ticketPage.hasPrevious || ticketPage.hasNext || tickets.length > 0) && (
              <PaginationControls
                compact
                totalCount={ticketPage.totalCount}
                returnedCount={tickets.length}
                rangeStart={ticketPage.rangeStart}
                rangeEnd={ticketPage.rangeEnd}
                hasNext={ticketPage.hasNext}
                hasPrevious={ticketPage.hasPrevious}
                loading={loadingTickets}
                pageSize={ticketPage.pageSize}
                onPageSizeChange={(n) => loadTickets(null, true, { pageSize: n })}
                onPrevious={() =>
                  loadTickets(null, true, { cursor: ticketPage.previousCursor, direction: "prev" })
                }
                onNext={() =>
                  loadTickets(null, true, { cursor: ticketPage.nextCursor, direction: "next" })
                }
              />
            )}
          </div>
        </div>
      )}

      {/* ---------------- BILLING & HITL REFUNDS ---------------- */}
      {tab === "billing" && (
        <div className="page">
          <div className="box">
            <div className="apart wrap head" style={{ gap: 12 }}>
              <div>
                <h1>Billing & refunds</h1>
                <p className="quiet">Organization invoices and human-in-the-loop refund approvals (&gt; $100)</p>
              </div>
              <button type="button" className="btn" onClick={() => loadInvoices()}>
                <Icon name="refresh" size={15} />
                Refresh
              </button>
            </div>

            {activePendingHitls.length > 0 && (
              <div className="panel padded" style={{ marginBottom: 20, borderColor: "#f0dfa2", background: "#fffdf3" }}>
                <div className="apart wrap" style={{ gap: 10, marginBottom: 12 }}>
                  <div className="flex">
                    <Icon name="shield" size={18} />
                    <h3>Pending Orchestrator HITL Approvals ({activePendingHitls.length})</h3>
                  </div>
                  <input
                    className="control"
                    style={{ maxWidth: 260 }}
                    value={hitlRejectReason}
                    onChange={(e) => setHitlRejectReason(e.target.value)}
                    placeholder="Rejection reason (min 3 chars)"
                  />
                </div>
                <div className="stack" style={{ gap: 10 }}>
                  {activePendingHitls.map((h) => {
                    const hKey = h.execution_id || h.job_id || `${h.invoice_id}:${h.amount}`;
                    const busy = submittingHitlKey === hKey;
                    return (
                      <div key={hKey} className="apart wrap" style={{ gap: 10, padding: "10px 12px", background: "#fff", borderRadius: 10, border: "1px solid #ece2ba" }}>
                        <div>
                          <strong className="sm">${h.amount}</strong> on invoice <code>{h.invoice_id}</code>
                          <div className="muted">mode={h.mode || "?"} · exec={h.execution_id || "none"}</div>
                        </div>
                        <div className="line">
                          <button
                            type="button"
                            className="btn primary btn-sm"
                            disabled={busy || Boolean(submittingHitlKey)}
                            onClick={() => handlePendingHitlDecision(h, "approved")}
                          >
                            {busy ? "Working..." : "Approve & resume"}
                          </button>
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            disabled={busy || Boolean(submittingHitlKey) || hitlRejectReason.trim().length < 3}
                            onClick={() => handlePendingHitlDecision(h, "rejected")}
                          >
                            Reject
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="split">
              <div className="panel">
                {invoices.length === 0 ? (
                  <div className="empty">
                    <Icon name="receipt" size={26} />
                    <strong>No invoices</strong>
                  </div>
                ) : (
                  invoices.map((inv) => {
                    const invCust = resolveCustomerInfo(inv, customersById);
                    return (
                      <button
                        key={inv.id}
                        type="button"
                        className={`selectrow ${invoiceId === inv.id ? "active" : ""}`}
                        onClick={() => setInvoiceId(inv.id)}
                      >
                        <span className="sp">
                          <strong className="sm" style={{ display: "block" }}>{inv.product_name}</strong>
                          <small>{invCust.name} · #{inv.id.slice(0, 8)}</small>
                        </span>
                        <span className="stack" style={{ alignItems: "flex-end", gap: 4 }}>
                          <strong className="sm">${inv.amount}</strong>
                          <StatusPill status={inv.status} />
                        </span>
                      </button>
                    );
                  })
                )}
                {(invoicePage.hasPrevious || invoicePage.hasNext || invoices.length > 0) && (
                  <div style={{ padding: "8px 10px" }}>
                    <PaginationControls
                      compact
                      totalCount={invoicePage.totalCount}
                      returnedCount={invoices.length}
                      rangeStart={invoicePage.rangeStart}
                      rangeEnd={invoicePage.rangeEnd}
                      hasNext={invoicePage.hasNext}
                      hasPrevious={invoicePage.hasPrevious}
                      loading={loadingInvoices}
                      pageSize={invoicePage.pageSize}
                      onPageSizeChange={(n) => loadInvoices({ pageSize: n })}
                      onPrevious={() =>
                        loadInvoices({ cursor: invoicePage.previousCursor, direction: "prev" })
                      }
                      onNext={() =>
                        loadInvoices({ cursor: invoicePage.nextCursor, direction: "next" })
                      }
                    />
                  </div>
                )}
              </div>

              <div className="panel padded">
                {selectedInvoice && (
                  <>
                    <div className="apart wrap" style={{ gap: 10 }}>
                      <div>
                        <CopyBadge value={selectedInvoice.id} label="Invoice" />
                        <h2 style={{ marginTop: 8 }}>{selectedInvoice.product_name}</h2>
                      </div>
                      <StatusPill status={selectedInvoice.status} />
                    </div>
                    <div className="stats">
                      <div>
                        <small>Total</small>
                        <b>${selectedInvoice.amount}</b>
                      </div>
                      <div>
                        <small>Refunded</small>
                        <b>${selectedInvoice.refunded_amount}</b>
                      </div>
                      <div>
                        <small>Remaining</small>
                        <b>${(Number(selectedInvoice.amount) - Number(selectedInvoice.refunded_amount)).toFixed(2)}</b>
                      </div>
                    </div>
                  </>
                )}

                <h3 style={{ marginBottom: 10 }}>Issue or approve refund</h3>
                <div className="notice" style={{ marginBottom: 14 }}>
                  Refunds above <strong>$100.00</strong> require a single-use HMAC admin approval token before execution.
                </div>

                <form onSubmit={handleIssueRefund} className="formstack">
                  <label>
                    Invoice UUID
                    <input value={invoiceId} onChange={(e) => setInvoiceId(e.target.value)} required />
                  </label>
                  <div className="flex wrap" style={{ gap: 12 }}>
                    <label className="sp" style={{ minWidth: 140 }}>
                      Amount ($)
                      <input value={refundAmount} onChange={(e) => setRefundAmount(e.target.value)} required />
                    </label>
                    <label className="sp" style={{ minWidth: 200 }}>
                      Idempotency key
                      <div className="flex" style={{ gap: 6 }}>
                        <input value={idemKey} onChange={(e) => setIdemKey(e.target.value)} required />
                        <button type="button" className="btn btn-sm" onClick={() => setIdemKey(newIdemKey())}>
                          New
                        </button>
                      </div>
                    </label>
                  </div>
                  <label>
                    Reason
                    <input value={refundReason} onChange={(e) => setRefundReason(e.target.value)} required />
                  </label>
                  <label>
                    Approval token (for refunds &gt; $100)
                    <input
                      value={approvalToken}
                      onChange={(e) => setApprovalToken(e.target.value)}
                      placeholder="Mint below, or leave empty to test REQUIRES_APPROVAL"
                    />
                  </label>
                  <div className="flex wrap" style={{ gap: 10 }}>
                    <button type="button" className="btn" disabled={submittingBilling} onClick={handleApproveRefund}>
                      <Icon name="shield" size={15} />
                      1. Mint approval token
                    </button>
                    <button type="submit" className="btn primary" disabled={submittingBilling}>
                      <Icon name="creditCard" size={15} />
                      2. Execute refund
                    </button>
                  </div>
                </form>

                {billingResult && (
                  <pre className="code-block" style={{ marginTop: 14 }}>
                    {JSON.stringify(billingResult, null, 2)}
                  </pre>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ---------------- KNOWLEDGE BASE ---------------- */}
      {tab === "kb" && (
        <div className="page">
          <div className="box">
            <div className="apart wrap head" style={{ gap: 12 }}>
              <div>
                <h1>Knowledge base</h1>
                <p className="quiet">
                  Authorized tiers: {user.authorized_kb_tiers.join(", ")} · Powered by <code>rag-builder</code>
                </p>
              </div>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  loadKb();
                  loadKbDocuments();
                }}
              >
                <Icon name="refresh" size={15} />
                Refresh
              </button>
            </div>

            <div className="split-even">
              {/* Search & Articles */}
              <div className="panel">
                <form onSubmit={loadKb} className="flex wrap filters">
                  <label className="field">
                    <Icon name="search" size={16} />
                    <input
                      value={kbQuery}
                      onChange={(e) => setKbQuery(e.target.value)}
                      placeholder="Search authorized KB..."
                    />
                  </label>
                  <select value={kbTier} onChange={(e) => setKbTier(e.target.value)}>
                    <option value="">All tiers</option>
                    <option value="public">Public</option>
                    <option value="internal_staff">Internal staff</option>
                    <option value="admin_only">Admin only</option>
                  </select>
                  <button type="submit" className="btn primary btn-sm">
                    Search
                  </button>
                </form>
                {kbResults.length === 0 ? (
                  <div className="empty">
                    <Icon name="bookOpen" size={26} />
                    <strong>No matching chunks</strong>
                    <span>Try a broader query or ingest a document.</span>
                  </div>
                ) : (
                  kbResults.map((a) => (
                    <details key={a.id} className="kb-item">
                      <summary>
                        <Icon name="fileText" size={16} />
                        <span className="sp">{a.title}</span>
                        <StatusPill status={a.access_level} />
                        <Icon name="chevronDown" size={16} className="chev" />
                      </summary>
                      <p>{a.content}</p>
                    </details>
                  ))
                )}
              </div>

              {/* Upload & Documents */}
              <div className="stack" style={{ gap: 16 }}>
                {kbActionNotice && <div className="notice">{kbActionNotice}</div>}

                {canWriteKb && (
                  <div className="panel padded">
                    <h3 style={{ marginBottom: 4 }}>Upload document</h3>
                    <p className="muted" style={{ marginBottom: 14 }}>
                      Supports PDF, DOCX, HTML, CSV, XLSX, XLS, TXT, and Markdown.
                    </p>
                    <form onSubmit={handleKbUpload} className="formstack">
                      <label>
                        File
                        <input
                          id="kb-doc-file-input"
                          type="file"
                          accept={ACCEPTED_KB_FORMATS}
                          onChange={(e) => setKbUploadFile(e.target.files?.[0] || null)}
                        />
                      </label>
                      <label>
                        Title (optional)
                        <input
                          value={kbUploadTitle}
                          onChange={(e) => setKbUploadTitle(e.target.value)}
                          placeholder="e.g. Refund Policy v2"
                        />
                      </label>
                      <div className="flex wrap" style={{ gap: 10 }}>
                        <label className="sp">
                          Access tier
                          <select value={kbUploadTier} onChange={(e) => setKbUploadTier(e.target.value)}>
                            <option value="public">Public</option>
                            <option value="internal_staff">Internal staff</option>
                            <option value="admin_only">Admin only</option>
                          </select>
                        </label>
                        <label className="sp">
                          Replace document_id (optional)
                          <input
                            value={kbUploadDocId}
                            onChange={(e) => setKbUploadDocId(e.target.value)}
                            placeholder="Keep empty for new"
                          />
                        </label>
                      </div>
                      <button
                        type="submit"
                        className="btn primary"
                        disabled={!kbUploadFile || kbUploading}
                      >
                        <Icon name="upload" size={15} />
                        {kbUploading ? "Uploading..." : "Upload & ingest"}
                      </button>
                    </form>
                  </div>
                )}

                {kbActiveJob && (
                  <div className="panel padded">
                    <div className="apart">
                      <strong className="sm">Ingestion job</strong>
                      <StatusPill status={kbActiveJob.status} />
                    </div>
                    <div className="muted" style={{ marginTop: 6 }}>
                      Job: <code>{kbActiveJob.job_id}</code><br />
                      Doc: <code>{kbActiveJob.document_id}</code> · Chunks: {kbActiveJob.chunks_created}
                    </div>
                    {kbActiveJob.error_message && (
                      <div className="alert-error compact">{kbActiveJob.error_message}</div>
                    )}
                    <button
                      type="button"
                      className="btn btn-sm topspace"
                      disabled={kbPollingJob}
                      onClick={() => handlePollKbJob(kbActiveJob.job_id)}
                    >
                      <Icon name="refresh" size={14} />
                      {kbPollingJob ? "Polling..." : "Refresh status"}
                    </button>
                  </div>
                )}

                <div className="panel">
                  <div className="apart" style={{ padding: "14px 18px", borderBottom: "1px solid var(--line)" }}>
                    <h3>Indexed documents ({kbDocs.length})</h3>
                    {kbLoadingDocs && <small>Refreshing...</small>}
                  </div>
                  {kbDocs.length === 0 ? (
                    <div className="empty">
                      <Icon name="fileText" size={24} />
                      <strong>No documents yet</strong>
                      <span>Upload a supported file above to populate the KB.</span>
                    </div>
                  ) : (
                    kbDocs.map((doc) => (
                      <div key={doc.document_id} className="doc-row">
                        <div className="apart wrap" style={{ gap: 8 }}>
                          <strong className="sm">{doc.title || doc.document_id}</strong>
                          <div className="line">
                            <StatusPill status={doc.access_level} />
                            <StatusPill status={doc.status} />
                          </div>
                        </div>
                        <div className="apart wrap" style={{ gap: 8 }}>
                          <small>
                            <code>{doc.document_id}</code> · {doc.chunk_count} chunk(s)
                          </small>
                          {canDeleteKb && (
                            <button
                              type="button"
                              className="btn btn-danger btn-sm"
                              disabled={kbDeletingId === doc.document_id}
                              onClick={() => handleDeleteKbDocument(doc.document_id)}
                            >
                              <Icon name="trash" size={13} />
                              {kbDeletingId === doc.document_id ? "Deleting..." : "Delete"}
                            </button>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                  {(kbDocPage.hasPrevious || kbDocPage.hasNext || kbDocs.length > 0) && (
                    <div style={{ padding: "8px 10px" }}>
                      <PaginationControls
                        compact
                        totalCount={kbDocPage.totalCount}
                        returnedCount={kbDocs.length}
                        rangeStart={kbDocPage.rangeStart}
                        rangeEnd={kbDocPage.rangeEnd}
                        hasNext={kbDocPage.hasNext}
                        hasPrevious={kbDocPage.hasPrevious}
                        loading={kbLoadingDocs}
                        pageSize={kbDocPage.pageSize}
                        onPageSizeChange={(n) => loadKbDocuments({ pageSize: n })}
                        onPrevious={() =>
                          loadKbDocuments({ cursor: kbDocPage.previousCursor, direction: "prev" })
                        }
                        onNext={() =>
                          loadKbDocuments({ cursor: kbDocPage.nextCursor, direction: "next" })
                        }
                      />
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ---------------- SETTINGS / ADMIN ---------------- */}
      {tab === "admin" && canManageOrgSettings && (
        <div className="page">
          <div className="box">
            <div className="apart wrap head" style={{ gap: 12 }}>
              <div>
                <h1>Settings</h1>
                <p className="quiet">Organization routing, AI domain guardrails, roles, and audit logs</p>
              </div>
              <button type="button" className="btn" onClick={loadAdminData}>
                <Icon name="refresh" size={15} />
                Refresh
              </button>
            </div>

            <div className="split" style={{ gridTemplateColumns: "240px minmax(0, 1fr)" }}>
              <nav className="panel" style={{ padding: 6 }}>
                {[
                  ["routing", "workflow", "Ticket routing"],
                  ["scope", "shield", "AI scope"],
                  ...(isAdmin
                    ? [
                        ["team", "users", "Team & roles"],
                        ["audit", "history", "Audit log"],
                      ]
                    : []),
                ].map(([key, icon, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={`choice ${settingsSection === key ? "active" : ""}`}
                    style={{ border: 0, borderRadius: 9 }}
                    onClick={() => setSettingsSection(key)}
                  >
                    <Icon name={icon} size={16} />
                    <span>{label}</span>
                  </button>
                ))}
              </nav>

              <div className="panel padded">
                {settingsSection === "routing" && (
                  <>
                    <h2 style={{ marginBottom: 4 }}>Ticket routing</h2>
                    <p className="quiet sm" style={{ marginBottom: 18 }}>
                      Control how escalated and newly created tickets are assigned to available agents.
                    </p>
                    {routingSettings ? (
                      <form onSubmit={handleSaveRoutingSettings} className="formstack" style={{ maxWidth: 460 }}>
                        <label style={{ display: "flex", alignItems: "center", gap: 10, fontWeight: 520 }}>
                          <input
                            type="checkbox"
                            style={{ width: 16, height: 16, minHeight: 16 }}
                            checked={routingSettings.auto_assign_enabled}
                            onChange={(e) =>
                              setRoutingSettings({ ...routingSettings, auto_assign_enabled: e.target.checked })
                            }
                          />
                          Auto-assign enabled
                        </label>
                        <label style={{ display: "flex", alignItems: "center", gap: 10, fontWeight: 520 }}>
                          <input
                            type="checkbox"
                            style={{ width: 16, height: 16, minHeight: 16 }}
                            checked={routingSettings.assign_on_escalation_only}
                            onChange={(e) =>
                              setRoutingSettings({ ...routingSettings, assign_on_escalation_only: e.target.checked })
                            }
                          />
                          Assign on escalation only
                        </label>
                        <label>
                          Routing strategy
                          <select
                            value={routingSettings.strategy}
                            onChange={(e) =>
                              setRoutingSettings({ ...routingSettings, strategy: e.target.value })
                            }
                          >
                            <option value="round_robin">Round robin</option>
                            <option value="least_loaded">Least loaded</option>
                          </select>
                        </label>
                        <div className="flex wrap" style={{ gap: 10 }}>
                          <button type="submit" className="btn primary" disabled={savingRouting}>
                            {savingRouting ? "Saving..." : "Save routing"}
                          </button>
                          {routingNotice && <span className="pill resolved">{routingNotice}</span>}
                        </div>
                      </form>
                    ) : (
                      <p className="muted">Loading routing settings...</p>
                    )}
                  </>
                )}

                {settingsSection === "scope" && (
                  <>
                    <h2 style={{ marginBottom: 4 }}>AI scope & domain guardrails</h2>
                    <p className="quiet sm" style={{ marginBottom: 18 }}>
                      Restrict the assistant to your organization&apos;s products, services, and authorized support topics.
                    </p>
                    {domainForm ? (
                      <form onSubmit={handleSaveDomainConfig} className="formstack">
                        <label>
                          Business domain
                          <input
                            value={domainForm.business_domain}
                            onChange={(e) => setDomainForm({ ...domainForm, business_domain: e.target.value })}
                            placeholder="e.g. b2b_saas_customer_support"
                            required
                          />
                        </label>
                        <label>
                          Organization description
                          <textarea
                            rows={2}
                            value={domainForm.organization_description}
                            onChange={(e) => setDomainForm({ ...domainForm, organization_description: e.target.value })}
                            placeholder="Describe products, services, and support scope for this tenant"
                          />
                        </label>
                        <label>
                          Supported products (comma-separated)
                          <input
                            value={domainForm.supported_products_text}
                            onChange={(e) => setDomainForm({ ...domainForm, supported_products_text: e.target.value })}
                            placeholder="Enterprise Cloud Suite, API Gateway Pro"
                          />
                        </label>
                        <label>
                          Supported services (comma-separated)
                          <input
                            value={domainForm.supported_services_text}
                            onChange={(e) => setDomainForm({ ...domainForm, supported_services_text: e.target.value })}
                            placeholder="Customer Support, Billing & Refund Operations"
                          />
                        </label>
                        <label>
                          Allowed support topics (comma-separated)
                          <input
                            value={domainForm.allowed_support_topics_text}
                            onChange={(e) => setDomainForm({ ...domainForm, allowed_support_topics_text: e.target.value })}
                            placeholder="billing, refunds, tickets, API errors, SSO"
                          />
                        </label>
                        <label>
                          Supported integrations (comma-separated)
                          <input
                            value={domainForm.supported_integrations_text}
                            onChange={(e) => setDomainForm({ ...domainForm, supported_integrations_text: e.target.value })}
                            placeholder="REST API, JWT SSO, OAuth2, Webhooks"
                          />
                        </label>
                        <label>
                          Customer refusal message (optional)
                          <textarea
                            rows={2}
                            value={domainForm.customer_refusal_message}
                            onChange={(e) => setDomainForm({ ...domainForm, customer_refusal_message: e.target.value })}
                            placeholder="Leave blank for default customer support refusal"
                          />
                        </label>
                        <label>
                          Staff Copilot refusal message (optional)
                          <textarea
                            rows={2}
                            value={domainForm.staff_refusal_message}
                            onChange={(e) => setDomainForm({ ...domainForm, staff_refusal_message: e.target.value })}
                            placeholder="Leave blank for default staff Copilot refusal"
                          />
                        </label>
                        <div className="flex wrap" style={{ gap: 10 }}>
                          <button type="submit" className="btn primary" disabled={savingDomain}>
                            {savingDomain ? "Saving..." : "Save AI scope"}
                          </button>
                          {domainNotice && <span className="pill resolved">{domainNotice}</span>}
                        </div>
                      </form>
                    ) : (
                      <p className="muted">Loading domain configuration...</p>
                    )}
                  </>
                )}

                {settingsSection === "team" && isAdmin && (
                  <div className="stack" style={{ gap: 22 }}>
                    <div>
                      <h2 style={{ marginBottom: 4 }}>Roles ({roles.length}) & permissions ({permissions.length})</h2>
                      <div className="stack" style={{ gap: 8, marginTop: 12 }}>
                        {roles.map((r) => (
                          <div key={r.id} style={{ padding: "12px 14px", border: "1px solid var(--line)", borderRadius: 10 }}>
                            <div className="apart">
                              <strong className="sm">{r.name}</strong>
                              {r.is_system && <span className="pill">system</span>}
                            </div>
                            <div className="muted" style={{ marginTop: 4 }}>
                              <code>{r.permissions.join(", ")}</code>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div>
                      <h2 style={{ marginBottom: 4 }}>Organization users ({usersPage.totalCount ?? users.length})</h2>
                      <div className="stack" style={{ gap: 8, marginTop: 12 }}>
                        {users.map((u) => (
                          <div key={u.id} style={{ padding: "12px 14px", border: "1px solid var(--line)", borderRadius: 10 }}>
                            <div className="apart wrap" style={{ gap: 8 }}>
                              <div className="flex">
                                <span className={`avatar tiny ${avatarToneClass(u.id)}`}>{getInitials(u.full_name)}</span>
                                <div>
                                  <strong className="sm">{u.full_name}</strong>
                                  <div className="muted">{u.email}</div>
                                </div>
                              </div>
                              <StatusPill status={u.is_active ? "active" : "disabled"} />
                            </div>
                            <div className="flex wrap" style={{ gap: 6, marginTop: 8 }}>
                              <CopyBadge value={u.id} short label="user" />
                              {u.customer_id && <CopyBadge value={u.customer_id} short label="customer" />}
                            </div>
                          </div>
                        ))}
                      </div>
                      {(usersPage.hasPrevious || usersPage.hasNext) && (
                        <PaginationControls
                          compact
                          totalCount={usersPage.totalCount}
                          returnedCount={users.length}
                          rangeStart={usersPage.rangeStart}
                          rangeEnd={usersPage.rangeEnd}
                          hasNext={usersPage.hasNext}
                          hasPrevious={usersPage.hasPrevious}
                          loading={loadingUsers}
                          onPrevious={() =>
                            loadUsersPage({ cursor: usersPage.previousCursor, direction: "prev" })
                          }
                          onNext={() =>
                            loadUsersPage({ cursor: usersPage.nextCursor, direction: "next" })
                          }
                        />
                      )}
                    </div>
                  </div>
                )}

                {settingsSection === "audit" && isAdmin && (
                  <>
                    <h2 style={{ marginBottom: 4 }}>Audit log ({auditPage.totalCount ?? auditLogs.length})</h2>
                    <p className="quiet sm" style={{ marginBottom: 14 }}>
                      Immutable record of administrative, financial, and security actions.
                    </p>
                    <div className="stack" style={{ gap: 10 }}>
                      {auditLogs.map((log) => (
                        <div key={log.id} style={{ padding: "12px 14px", border: "1px solid var(--line)", borderRadius: 10 }}>
                          <div className="apart wrap" style={{ gap: 8 }}>
                            <div className="flex">
                              <span className="pill open">{log.action}</span>
                              <code>{log.resource_type}</code>
                            </div>
                            <small>{formatTimestamp(log.created_at)}</small>
                          </div>
                          <div className="flex wrap" style={{ gap: 6, marginTop: 6 }}>
                            <CopyBadge value={log.id} short label="audit" />
                            {log.actor_id && <CopyBadge value={log.actor_id} short label="actor" />}
                            {log.resource_id && <CopyBadge value={log.resource_id} short label="resource" />}
                          </div>
                          <pre className="code-block">{JSON.stringify(log.details, null, 2)}</pre>
                        </div>
                      ))}
                    </div>
                    {(auditPage.hasPrevious || auditPage.hasNext) && (
                      <PaginationControls
                        compact
                        totalCount={auditPage.totalCount}
                        returnedCount={auditLogs.length}
                        rangeStart={auditPage.rangeStart}
                        rangeEnd={auditPage.rangeEnd}
                        hasNext={auditPage.hasNext}
                        hasPrevious={auditPage.hasPrevious}
                        loading={loadingAudits}
                        onPrevious={() =>
                          loadAuditPage({ cursor: auditPage.previousCursor, direction: "prev" })
                        }
                        onNext={() =>
                          loadAuditPage({ cursor: auditPage.nextCursor, direction: "next" })
                        }
                      />
                    )}
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ---------------- MODALS ---------------- */}
      {showFiltersModal && (
        <div
          className="modal-backdrop"
          onClick={(e) => e.target === e.currentTarget && setShowFiltersModal(false)}
        >
          <div className="modal-card">
            <div className="apart dhead">
              <h3>Filter queue</h3>
              <button type="button" className="ico" onClick={() => setShowFiltersModal(false)}>
                <Icon name="x" size={17} />
              </button>
            </div>
            <div className="dbody formstack">
              <label>
                Status
                <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                  <option value="">All statuses</option>
                  <option value="open">Open</option>
                  <option value="in_progress">In progress</option>
                  <option value="resolved">Resolved</option>
                  <option value="closed">Closed</option>
                </select>
              </label>
              <label>
                Priority
                <select value={priorityFilter} onChange={(e) => setPriorityFilter(e.target.value)}>
                  <option value="">All priorities</option>
                  <option value="high">High</option>
                  <option value="medium">Medium</option>
                  <option value="low">Low</option>
                </select>
              </label>
              <label>
                Assignee
                <select value={assignmentFilter} onChange={(e) => setAssignmentFilter(e.target.value)}>
                  <option value="">All assignees</option>
                  <option value="mine">Assigned to me</option>
                  <option value="unassigned">Unassigned</option>
                  {agents.map((a) => (
                    <option key={a.id} value={a.id}>{a.full_name}</option>
                  ))}
                </select>
              </label>
              <div className="flex" style={{ justifyContent: "space-between", marginTop: 6 }}>
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    setStatusFilter("");
                    setPriorityFilter("");
                    setAssignmentFilter("");
                  }}
                >
                  Clear all
                </button>
                <button type="button" className="btn primary" onClick={() => setShowFiltersModal(false)}>
                  Apply
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {showDetailsModal && selected && (() => {
        const selectedCustomer = resolveCustomerInfo(selected, customersById);
        return (
          <div
            className="modal-backdrop"
            onClick={(e) => e.target === e.currentTarget && setShowDetailsModal(false)}
          >
            <div className="modal-card wide">
              <div className="apart dhead">
                <h3>Ticket details</h3>
                <button type="button" className="ico" onClick={() => setShowDetailsModal(false)}>
                  <Icon name="x" size={17} />
                </button>
              </div>
              <div className="dbody stack" style={{ gap: 14 }}>
                <div className="flex wrap" style={{ gap: 8 }}>
                  <CopyBadge value={selected.id} label="ticket_id" />
                  <CopyBadge value={selected.customer_id} label="customer_id" />
                  <CopyBadge value={selected.org_id} label="org_id" />
                  {selected.assigned_agent_id && (
                    <CopyBadge value={selected.assigned_agent_id} label="agent_id" />
                  )}
                </div>
                <div className="muted">
                  <div>Customer: <strong>{selectedCustomer.name}</strong> {selectedCustomer.email ? `(${selectedCustomer.email})` : ""}</div>
                  <div>Created: <code>{formatTimestamp(selected.created_at)}</code></div>
                  <div>First response: <code>{formatTimestamp(selected.first_response_at)}</code></div>
                  <div>Updated: <code>{formatTimestamp(selected.updated_at)}</code></div>
                  {selected.resolved_at && <div>Resolved: <code>{formatTimestamp(selected.resolved_at)}</code></div>}
                </div>
                <div className="flex wrap" style={{ gap: 8 }}>
                  {!selected.assigned_agent_id && (
                    <button
                      type="button"
                      className="btn primary btn-sm"
                      disabled={submittingAssign}
                      onClick={handleClaimTicket}
                    >
                      Claim ticket
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={submittingAssign}
                    onClick={handleAutoAssign}
                  >
                    {selected.assigned_agent_id ? "Re-route auto" : "Auto-assign"}
                  </button>
                </div>
                <details>
                  <summary className="sm link">Raw payload JSON</summary>
                  <pre className="code-block">
                    {JSON.stringify({ ticket: selected, customer: selectedCustomer, messages, notes }, null, 2)}
                  </pre>
                </details>
              </div>
            </div>
          </div>
        );
      })()}

      {showCopilotModal && (
        <div
          className="modal-backdrop"
          onClick={(e) => e.target === e.currentTarget && setShowCopilotModal(false)}
        >
          <div className="modal-card wide copilot" style={{ height: "85dvh", display: "flex", borderRadius: 18 }}>
            {copilotElement(() => setShowCopilotModal(false))}
          </div>
        </div>
      )}
    </div>
  );
}
