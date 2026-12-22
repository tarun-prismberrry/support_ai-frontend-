"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { apiRequest, buildPaginationQuery } from "../lib/api";
import {
  EMPTY_PAGE_STATE,
  formatTimestamp,
  formatUserSafeError,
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

export default function CustomerPortal({
  token,
  user,
  brand,
  onTrace,
  onSseEvent,
  activeTab: controlledTab,
  onTabChange,
}) {
  const [internalTab, setInternalTab] = useState("chat");
  const tab = controlledTab ?? internalTab;
  const setTab = (next) => {
    if (onTabChange) onTabChange(next);
    else setInternalTab(next);
  };

  const [ticketPage, setTicketPage] = useState(EMPTY_PAGE_STATE);
  const [loadingTickets, setLoadingTickets] = useState(false);
  const [selectedTicket, setSelectedTicket] = useState(null);
  const [messagePage, setMessagePage] = useState(EMPTY_PAGE_STATE);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [ticketSearch, setTicketSearch] = useState("");
  const [ticketStatusFilter, setTicketStatusFilter] = useState("");
  const [ticketPriorityFilter, setTicketPriorityFilter] = useState("");
  const [replyText, setReplyText] = useState("");

  const [invoicePage, setInvoicePage] = useState(EMPTY_PAGE_STATE);
  const [loadingInvoices, setLoadingInvoices] = useState(false);
  const [selectedInvoiceId, setSelectedInvoiceId] = useState("");

  const tickets = ticketPage.items;
  const ticketMessages = messagePage.items;
  const invoices = invoicePage.items;

  const [kbQuery, setKbQuery] = useState("");
  const [kbResults, setKbResults] = useState([]);
  const [kbLoading, setKbLoading] = useState(false);

  const [showNewTicketModal, setShowNewTicketModal] = useState(false);
  const [showTicketDetailsModal, setShowTicketDetailsModal] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newCategory, setNewCategory] = useState("billing");
  const [newPriority, setNewPriority] = useState("medium");

  const [error, setError] = useState("");
  const [submittingTicket, setSubmittingTicket] = useState(false);
  const [submittingReply, setSubmittingReply] = useState(false);
  const [submittingClose, setSubmittingClose] = useState(false);

  async function loadTickets(
    targetId = null,
    openDetail = false,
    { cursor = null, direction = null, pageSize = ticketPage.pageSize } = {}
  ) {
    setError("");
    setLoadingTickets(true);
    try {
      const qs = buildPaginationQuery({
        page_size: pageSize,
        cursor: cursor || undefined,
      });
      const res = await apiRequest(`/api/v1/tickets${qs}`, { token, onTrace });
      const nextState = toPaginatedState(res, ticketPage, direction, pageSize);
      setTicketPage(nextState);
      const rows = nextState.items;
      if (targetId) {
        const found = rows.find((t) => t.id === targetId);
        if (found) await openTicket(found);
      } else if (openDetail && selectedTicket) {
        const found = rows.find((t) => t.id === selectedTicket.id);
        if (found) await openTicket(found);
      }
    } catch (err) {
      setError(formatUserSafeError(err));
    } finally {
      setLoadingTickets(false);
    }
  }

  async function openTicket(ticket, { cursor = null, direction = null } = {}) {
    setSelectedTicket(ticket);
    setError("");
    setLoadingMessages(true);
    try {
      const qs = buildPaginationQuery({ page_size: 20, cursor: cursor || undefined });
      const res = await apiRequest(`/api/v1/tickets/${ticket.id}/messages${qs}`, {
        token,
        onTrace,
      });
      setMessagePage(toPaginatedState(res, messagePage, direction, 20));
    } catch (err) {
      setError(formatUserSafeError(err));
    } finally {
      setLoadingMessages(false);
    }
  }

  async function loadInvoices({ cursor = null, direction = null, pageSize = invoicePage.pageSize } = {}) {
    setError("");
    setLoadingInvoices(true);
    try {
      const qs = buildPaginationQuery({ page_size: pageSize, cursor: cursor || undefined });
      const res = await apiRequest(`/api/v1/invoices${qs}`, { token, onTrace });
      const nextState = toPaginatedState(res, invoicePage, direction, pageSize);
      setInvoicePage(nextState);
      if (nextState.items.length > 0 && !selectedInvoiceId) {
        setSelectedInvoiceId(nextState.items[0].id);
      }
    } catch (err) {
      setError(formatUserSafeError(err));
    } finally {
      setLoadingInvoices(false);
    }
  }

  async function searchKb(e) {
    if (e) e.preventDefault();
    setError("");
    const trimmed = kbQuery.trim();
    if (!trimmed) {
      setKbResults([]);
      return;
    }
    setKbLoading(true);
    try {
      const res = await apiRequest("/api/v1/kb/search", {
        method: "POST",
        token,
        onTrace,
        body: { query: trimmed, limit: 15 },
      });
      setKbResults(res.results || []);
    } catch (err) {
      setError(formatUserSafeError(err));
    } finally {
      setKbLoading(false);
    }
  }

  useEffect(() => {
    if (tab === "tickets") loadTickets();
    if (tab === "invoices") loadInvoices();
    if (tab === "help") searchKb();
  }, [tab]);

  const filteredTickets = useMemo(() => {
    const q = ticketSearch.trim().toLowerCase();
    return tickets.filter((t) => {
      if (ticketStatusFilter && t.status !== ticketStatusFilter) return false;
      if (ticketPriorityFilter && t.priority !== ticketPriorityFilter) return false;
      if (
        q &&
        !`${t.title} ${t.id} ${t.category}`.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [tickets, ticketSearch, ticketStatusFilter, ticketPriorityFilter]);

  const selectedInvoice =
    invoices.find((inv) => inv.id === selectedInvoiceId) || invoices[0] || null;

  async function handleCreateTicket(e) {
    e.preventDefault();
    if (submittingTicket) return;
    setSubmittingTicket(true);
    setError("");
    try {
      const created = await apiRequest("/api/v1/tickets", {
        method: "POST",
        token,
        onTrace,
        body: {
          title: newTitle.trim(),
          description: newDesc.trim(),
          category: newCategory,
          priority: newPriority,
          channel: "web",
        },
      });
      setNewTitle("");
      setNewDesc("");
      setShowNewTicketModal(false);
      setTab("tickets");
      await loadTickets(created.id, true);
    } catch (err) {
      setError(formatUserSafeError(err));
    } finally {
      setSubmittingTicket(false);
    }
  }

  async function handleReply(e) {
    e?.preventDefault();
    if (!selectedTicket || !replyText.trim() || submittingReply) return;
    setSubmittingReply(true);
    setError("");
    try {
      await apiRequest(`/api/v1/tickets/${selectedTicket.id}/messages`, {
        method: "POST",
        token,
        onTrace,
        body: { body: replyText.trim(), sender_type: "customer" },
      });
      setReplyText("");
      await openTicket(selectedTicket);
    } catch (err) {
      setError(formatUserSafeError(err));
    } finally {
      setSubmittingReply(false);
    }
  }

  async function handleCloseTicket() {
    if (!selectedTicket || submittingClose) return;
    setSubmittingClose(true);
    setError("");
    try {
      const updated = await apiRequest(`/api/v1/tickets/${selectedTicket.id}/status`, {
        method: "PATCH",
        token,
        onTrace,
        body: { status: "closed" },
      });
      setSelectedTicket(updated);
      await loadTickets(updated.id, true);
    } catch (err) {
      setError(formatUserSafeError(err));
    } finally {
      setSubmittingClose(false);
    }
  }

  async function probeStaffNotes() {
    if (!selectedTicket) return;
    setError("");
    try {
      await apiRequest(`/api/v1/tickets/${selectedTicket.id}/notes`, { token, onTrace });
    } catch (err) {
      setError(`RBAC Blocked as Expected (${err.status}): ${err.message}`);
    }
  }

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

      {/* Keep Chat mounted so live SSE streams survive tab switches */}
      <div
        style={{
          display: tab === "chat" ? "flex" : "none",
          flexDirection: "column",
          flex: 1,
          minHeight: 0,
        }}
      >
        <ChatWidget
          token={token}
          brandName={brand.name}
          orgId={user.org_id}
          userId={user.user_id || user.id}
          userName={user.full_name}
          mode="customer"
          onTrace={onTrace}
          onSseEvent={onSseEvent}
          onCreateTicket={() => setShowNewTicketModal(true)}
          onOpenTicket={(tid) => {
            setTab("tickets");
            loadTickets(tid, true);
          }}
        />
      </div>

      {/* MY TICKETS */}
      {tab === "tickets" && (
        selectedTicket ? (
          <div className="page">
            <div className="box" style={{ maxWidth: 880 }}>
              <div className="apart wrap" style={{ gap: 12, marginBottom: 16 }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setSelectedTicket(null)}
                >
                  <Icon name="chevronLeft" size={15} />
                  All tickets
                </button>
                <div className="line">
                  {selectedTicket.status === "resolved" && (
                    <button
                      type="button"
                      className="btn primary btn-sm"
                      disabled={submittingClose}
                      onClick={handleCloseTicket}
                    >
                      <Icon name="check" size={14} />
                      {submittingClose ? "Closing..." : "Confirm & Close"}
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setShowTicketDetailsModal(true)}
                  >
                    <Icon name="ellipsis" size={15} />
                    Details
                  </button>
                </div>
              </div>

              <div className="panel">
                <div className="thead">
                  <div className="flex wrap">
                    <CopyBadge value={selectedTicket.id} short label="Ticket" />
                    <StatusPill status={selectedTicket.status} />
                    <PriorityFlag priority={selectedTicket.priority} />
                    <small className="quiet">{selectedTicket.category}</small>
                  </div>
                  <h1>{selectedTicket.title}</h1>
                  {selectedTicket.description && (
                    <p className="quiet sm">{selectedTicket.description}</p>
                  )}
                </div>

                <div className="timeline">
                  {selectedTicket.resolution && (
                    <div className="notice-ok" style={{ marginBottom: 16 }}>
                      <strong>Resolution:</strong> {selectedTicket.resolution}
                    </div>
                  )}
                  <div className="day">Messages ({ticketMessages.length})</div>
                  {ticketMessages.length === 0 && (
                    <p className="muted" style={{ textAlign: "center", padding: "12px 0" }}>
                      No replies yet. Add a message below to update support.
                    </p>
                  )}
                  {ticketMessages.map((m) => {
                    const isCustomer = m.sender_type === "customer";
                    const name = isCustomer ? user.full_name || "You" : "Support Team";
                    return (
                      <div key={m.id} className={`msg ${isCustomer ? "" : "me"}`}>
                        <span className={`avatar ${isCustomer ? avatarToneClass(user.id) : ""}`}>
                          {isCustomer ? getInitials(name) : "ST"}
                        </span>
                        <div className="sp">
                          <div className="flex msgtop">
                            <b>{name}</b>
                            {!isCustomer && <span className="tag">Support</span>}
                            <small>{formatTimestamp(m.created_at)}</small>
                          </div>
                          <p>{m.body}</p>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {(messagePage.hasPrevious || messagePage.hasNext) && (
                  <div style={{ padding: "0 var(--pad)" }}>
                    <PaginationControls
                      compact
                      totalCount={messagePage.totalCount}
                      returnedCount={ticketMessages.length}
                      rangeStart={messagePage.rangeStart}
                      rangeEnd={messagePage.rangeEnd}
                      hasNext={messagePage.hasNext}
                      hasPrevious={messagePage.hasPrevious}
                      loading={loadingMessages}
                      onPrevious={() =>
                        openTicket(selectedTicket, {
                          cursor: messagePage.previousCursor,
                          direction: "prev",
                        })
                      }
                      onNext={() =>
                        openTicket(selectedTicket, {
                          cursor: messagePage.nextCursor,
                          direction: "next",
                        })
                      }
                    />
                  </div>
                )}

                <form onSubmit={handleReply} className="compose">
                  <div className="editor">
                    <textarea
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                      onKeyDown={(e) => {
                        if ((e.metaKey || e.ctrlKey) && e.key === "Enter") handleReply(e);
                      }}
                      placeholder="Reply to support..."
                    />
                    <div className="apart toolbar">
                      <small>Ctrl/⌘ + Enter to send</small>
                      <button
                        type="submit"
                        className="btn primary btn-sm"
                        disabled={submittingReply || !replyText.trim()}
                      >
                        <Icon name="send" size={14} />
                        {submittingReply ? "Sending..." : "Send"}
                      </button>
                    </div>
                  </div>
                </form>
              </div>
            </div>
          </div>
        ) : (
          <div className="page">
            <div className="box">
              <div className="apart wrap head" style={{ gap: 12 }}>
                <div>
                  <h1>My tickets</h1>
                  <p className="quiet">{filteredTickets.length} requests</p>
                </div>
                <div className="line">
                  <Link href="/tickets" className="btn btn-sm">
                    Full workspace
                  </Link>
                  <button type="button" className="btn" onClick={() => loadTickets()}>
                    <Icon name="refresh" size={15} />
                    Refresh
                  </button>
                  <button
                    type="button"
                    className="btn primary"
                    onClick={() => setShowNewTicketModal(true)}
                  >
                    <Icon name="plus" size={15} />
                    New ticket
                  </button>
                </div>
              </div>

              <div className="panel">
                <div className="flex wrap filters">
                  <label className="field">
                    <Icon name="search" size={16} />
                    <input
                      value={ticketSearch}
                      onChange={(e) => setTicketSearch(e.target.value)}
                      placeholder="Search tickets..."
                    />
                  </label>
                  <select
                    aria-label="Filter status"
                    value={ticketStatusFilter}
                    onChange={(e) => setTicketStatusFilter(e.target.value)}
                  >
                    <option value="">All statuses</option>
                    <option value="open">Open</option>
                    <option value="in_progress">In progress</option>
                    <option value="resolved">Resolved</option>
                    <option value="closed">Closed</option>
                  </select>
                  <select
                    aria-label="Filter priority"
                    value={ticketPriorityFilter}
                    onChange={(e) => setTicketPriorityFilter(e.target.value)}
                  >
                    <option value="">All priorities</option>
                    <option value="high">High</option>
                    <option value="medium">Medium</option>
                    <option value="low">Low</option>
                  </select>
                  {(ticketSearch || ticketStatusFilter || ticketPriorityFilter) && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => {
                        setTicketSearch("");
                        setTicketStatusFilter("");
                        setTicketPriorityFilter("");
                      }}
                    >
                      Reset
                    </button>
                  )}
                </div>

                <div className="listrow headrow">
                  <span>Subject</span>
                  <span>Status</span>
                  <span>Category</span>
                  <span>Priority</span>
                  <span>Created</span>
                </div>

                {filteredTickets.length === 0 ? (
                  <div className="empty">
                    <Icon name="ticket" size={26} />
                    <strong>No tickets found</strong>
                    <span>Try clearing filters or raise a new support ticket.</span>
                  </div>
                ) : (
                  filteredTickets.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      className="listrow"
                      onClick={() => openTicket(t)}
                    >
                      <span className="topic">
                        <strong className="sm">{t.title}</strong>
                        <small>#{t.id.slice(0, 8)}</small>
                      </span>
                      <span><StatusPill status={t.status} /></span>
                      <span className="quiet sm">{t.category}</span>
                      <span><PriorityFlag priority={t.priority} /></span>
                      <small>{formatRelativeAge(t.created_at)}</small>
                    </button>
                  ))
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
                  onPageSizeChange={(n) => loadTickets(null, false, { pageSize: n })}
                  onPrevious={() =>
                    loadTickets(null, false, { cursor: ticketPage.previousCursor, direction: "prev" })
                  }
                  onNext={() =>
                    loadTickets(null, false, { cursor: ticketPage.nextCursor, direction: "next" })
                  }
                />
              )}
            </div>
          </div>
        )
      )}

      {/* INVOICES */}
      {tab === "invoices" && (
        <div className="page">
          <div className="box">
            <div className="apart wrap head" style={{ gap: 12 }}>
              <div>
                <h1>Invoices</h1>
                <p className="quiet">Billing history and refund status for your account</p>
              </div>
              <button type="button" className="btn" onClick={() => loadInvoices()}>
                <Icon name="refresh" size={15} />
                Refresh
              </button>
            </div>

            {invoices.length === 0 ? (
              <div className="panel empty">
                <Icon name="receipt" size={28} />
                <strong>{loadingInvoices ? "Loading invoices..." : "No invoices yet"}</strong>
                <span>Invoices associated with your account will appear here.</span>
              </div>
            ) : (
              <>
              <div className="split">
                <div className="panel">
                  {invoices.map((inv) => (
                    <button
                      key={inv.id}
                      type="button"
                      className={`selectrow ${selectedInvoice?.id === inv.id ? "active" : ""}`}
                      onClick={() => setSelectedInvoiceId(inv.id)}
                    >
                      <span className="sp">
                        <strong className="sm" style={{ display: "block" }}>
                          {inv.product_name}
                        </strong>
                        <small>#{inv.id.slice(0, 8)} · {formatRelativeAge(inv.created_at)}</small>
                      </span>
                      <span className="stack" style={{ alignItems: "flex-end", gap: 4 }}>
                        <strong className="sm">${inv.amount}</strong>
                        <StatusPill status={inv.status} />
                      </span>
                    </button>
                  ))}
                </div>

                {selectedInvoice && (
                  <div className="panel padded">
                    <div className="apart wrap" style={{ gap: 12 }}>
                      <div>
                        <CopyBadge value={selectedInvoice.id} label="Invoice" />
                        <h2 style={{ marginTop: 10 }}>{selectedInvoice.product_name}</h2>
                        <small>{formatTimestamp(selectedInvoice.created_at)}</small>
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
                        <small>Net paid</small>
                        <b>
                          $
                          {(
                            Number(selectedInvoice.amount) -
                            Number(selectedInvoice.refunded_amount)
                          ).toFixed(2)}
                        </b>
                      </div>
                    </div>

                    <button
                      type="button"
                      className="btn primary"
                      onClick={() => setTab("chat")}
                    >
                      <Icon name="message" size={15} />
                      Ask about this invoice
                    </button>
                  </div>
                )}
              </div>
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
              </>
            )}
          </div>
        </div>
      )}

      {/* HELP CENTER */}
      {tab === "help" && (
        <div className="page">
          <div className="box" style={{ maxWidth: 920 }}>
            <div className="apart wrap head" style={{ gap: 12 }}>
              <div>
                <h1>Help center</h1>
                <p className="quiet">Public guides and policies for {brand.name}</p>
              </div>
              <button
                type="button"
                className="btn primary"
                onClick={() => setShowNewTicketModal(true)}
              >
                <Icon name="ticketPlus" size={15} />
                Contact support
              </button>
            </div>

            <form
              onSubmit={searchKb}
              className="flex"
              style={{ gap: 10, marginBottom: 18 }}
            >
              <label className="field sp">
                <Icon name="search" size={16} />
                <input
                  value={kbQuery}
                  onChange={(e) => setKbQuery(e.target.value)}
                  placeholder="Search help articles (e.g. refund, password, API)..."
                />
              </label>
              <button type="submit" className="btn primary" disabled={kbLoading}>
                {kbLoading ? "Searching..." : "Search"}
              </button>
            </form>

            <div className="panel">
              {kbResults.length === 0 ? (
                <div className="empty">
                  <Icon name="bookOpen" size={26} />
                  <strong>{kbLoading ? "Searching articles..." : "No public articles matched"}</strong>
                  <span>Try a different keyword or ask our support assistant.</span>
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
          </div>
        </div>
      )}

      {/* NEW TICKET MODAL */}
      {showNewTicketModal && (
        <div
          className="modal-backdrop"
          onClick={(e) => e.target === e.currentTarget && setShowNewTicketModal(false)}
        >
          <div className="modal-card">
            <div className="apart dhead">
              <h3>New support ticket</h3>
              <button
                type="button"
                className="ico"
                aria-label="Close"
                onClick={() => setShowNewTicketModal(false)}
              >
                <Icon name="x" size={17} />
              </button>
            </div>
            <form onSubmit={handleCreateTicket} className="dbody formstack">
              <label>
                Subject
                <input
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="Brief summary of the issue"
                  required
                />
              </label>
              <label>
                Description
                <textarea
                  rows={4}
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  placeholder="Share steps, error messages, or relevant invoice info..."
                  required
                />
              </label>
              <div className="flex" style={{ gap: 12 }}>
                <label className="sp">
                  Category
                  <select value={newCategory} onChange={(e) => setNewCategory(e.target.value)}>
                    <option value="billing">Billing</option>
                    <option value="technical">Technical</option>
                    <option value="account">Account</option>
                    <option value="product">Product</option>
                  </select>
                </label>
                <label className="sp">
                  Priority
                  <select value={newPriority} onChange={(e) => setNewPriority(e.target.value)}>
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                  </select>
                </label>
              </div>
              <div className="flex" style={{ justifyContent: "flex-end", marginTop: 6 }}>
                <button
                  type="button"
                  className="btn"
                  onClick={() => setShowNewTicketModal(false)}
                >
                  Cancel
                </button>
                <button type="submit" className="btn primary" disabled={submittingTicket}>
                  {submittingTicket ? "Submitting..." : "Submit ticket"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* TICKET DETAILS MODAL */}
      {showTicketDetailsModal && selectedTicket && (
        <div
          className="modal-backdrop"
          onClick={(e) => e.target === e.currentTarget && setShowTicketDetailsModal(false)}
        >
          <div className="modal-card wide">
            <div className="apart dhead">
              <h3>Ticket details</h3>
              <button
                type="button"
                className="ico"
                aria-label="Close"
                onClick={() => setShowTicketDetailsModal(false)}
              >
                <Icon name="x" size={17} />
              </button>
            </div>
            <div className="dbody stack" style={{ gap: 12 }}>
              <div className="flex wrap">
                <CopyBadge value={selectedTicket.id} label="ticket_id" />
                <CopyBadge value={selectedTicket.customer_id} label="customer_id" />
                {selectedTicket.assigned_agent_id && (
                  <CopyBadge value={selectedTicket.assigned_agent_id} label="agent_id" />
                )}
              </div>
              <div className="muted">
                <div>Created: <code>{formatTimestamp(selectedTicket.created_at)}</code></div>
                <div>First response: <code>{formatTimestamp(selectedTicket.first_response_at)}</code></div>
                <div>Updated: <code>{formatTimestamp(selectedTicket.updated_at)}</code></div>
              </div>
              <div className="flex">
                <button type="button" className="btn btn-sm" onClick={probeStaffNotes}>
                  <Icon name="lock" size={14} />
                  Test Staff Notes (403)
                </button>
              </div>
              <details>
                <summary className="sm link">Raw payload JSON</summary>
                <pre className="code-block">
                  {JSON.stringify({ ticket: selectedTicket, messages: ticketMessages }, null, 2)}
                </pre>
              </details>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
