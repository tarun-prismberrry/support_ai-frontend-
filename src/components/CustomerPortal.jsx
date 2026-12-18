"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { apiRequest, buildPaginationQuery } from "../lib/api";
import {
  EMPTY_PAGE_STATE,
  formatTimestamp,
  formatUserSafeError,
  toPaginatedState,
} from "../lib/supportHelpers";
import { formatStatusLabel, getStatusTone } from "../lib/messageFormatter";
import ChatWidget from "./ChatWidget";
import CopyBadge from "./CopyBadge";
import PaginationControls from "./PaginationControls";

export default function CustomerPortal({ token, user, brand, onTrace, onSseEvent }) {
  const [tab, setTab] = useState("chat");
  const [ticketPage, setTicketPage] = useState(EMPTY_PAGE_STATE);
  const [loadingTickets, setLoadingTickets] = useState(false);
  const [selectedTicket, setSelectedTicket] = useState(null);
  const [messagePage, setMessagePage] = useState(EMPTY_PAGE_STATE);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [replyText, setReplyText] = useState("");
  const [invoicePage, setInvoicePage] = useState(EMPTY_PAGE_STATE);
  const [loadingInvoices, setLoadingInvoices] = useState(false);
  const [kbQuery, setKbQuery] = useState("refund");
  const [kbResults, setKbResults] = useState([]);
  const [newTitle, setNewTitle] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newCategory, setNewCategory] = useState("billing");
  const [error, setError] = useState("");
  const [submittingTicket, setSubmittingTicket] = useState(false);
  const [submittingReply, setSubmittingReply] = useState(false);
  const [submittingClose, setSubmittingClose] = useState(false);

  const tickets = ticketPage.items;
  const ticketMessages = messagePage.items;
  const invoices = invoicePage.items;

  async function loadTickets(
    targetId = null,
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
      const idToSelect = targetId || selectedTicket?.id;
      if (idToSelect) {
        const found = rows.find((t) => t.id === idToSelect);
        if (found) await openTicket(found);
      } else if (rows.length > 0) {
        await openTicket(rows[0]);
      } else {
        setSelectedTicket(null);
      }
    } catch (err) {
      setError(`${err.code}: ${err.message}`);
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
      setError(`${err.code}: ${err.message}`);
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
      setInvoicePage(toPaginatedState(res, invoicePage, direction, pageSize));
    } catch (err) {
      setError(`${err.code}: ${err.message}`);
    } finally {
      setLoadingInvoices(false);
    }
  }

  async function searchKb(e) {
    if (e) e.preventDefault();
    setError("");
    try {
      const res = await apiRequest("/api/v1/kb/search", {
        method: "POST",
        token,
        onTrace,
        body: { query: kbQuery.trim() || null, limit: 10 },
      });
      setKbResults(res.results || []);
    } catch (err) {
      setError(`${err.code} (${err.status}): ${err.message}`);
    }
  }

  useEffect(() => {
    if (tab === "tickets") loadTickets();
    if (tab === "invoices") loadInvoices();
    if (tab === "help") searchKb();
  }, [tab]);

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
          title: newTitle,
          description: newDesc,
          category: newCategory,
          priority: "medium",
          channel: "web",
        },
      });
      setNewTitle("");
      setNewDesc("");
      await loadTickets(created.id);
    } catch (err) {
      setError(formatUserSafeError(err));
    } finally {
      setSubmittingTicket(false);
    }
  }

  async function handleReply(e) {
    e.preventDefault();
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
      await loadTickets(updated.id);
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
      setError(`RBAC Blocked as Expected → ${err.code} (${err.status}): ${err.message}`);
    }
  }

  return (
    <div className="portal-wrap">
      <div className="subnav">
        <div className="btn-row">
          {[
            ["chat", "AI Support Chat"],
            ["tickets", "My Escalated Tickets"],
            ["invoices", "My Invoices"],
            ["help", "Help Center (Public KB)"],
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
        <span className="pill">Customer View · {user.email}</span>
      </div>

      {error && <div className="alert-error">{error}</div>}

      <div
        className="customer-chat-grid"
        style={{ display: tab === "chat" ? undefined : "none" }}
      >
        <div className="panel">
          <ChatWidget
            token={token}
            brandName={brand.name}
            orgId={user.org_id}
            userId={user.user_id || user.id}
            mode="customer"
            isStaff={false}
            onTrace={onTrace}
            onSseEvent={onSseEvent}
            onOpenTicket={(tid) => {
              setTab("tickets");
              loadTickets(tid);
            }}
          />
        </div>
          <aside className="panel info-aside">
            <div className="aside-header">
              <h3>How {brand.name} AI Works</h3>
              <span className="pill pill-blue">Live Orchestrator</span>
            </div>
            <div className="aside-steps">
              <div className="aside-step">
                <span className="step-num">1</span>
                <div>
                  <strong>Instant AI Triage</strong>
                  <p className="muted">
                    Questions stream in real time via <code>/api/v1/chat</code> &amp; Redis Streams.
                  </p>
                </div>
              </div>
              <div className="aside-step">
                <span className="step-num">2</span>
                <div>
                  <strong>Knowledge &amp; Account Tools</strong>
                  <p className="muted">
                    Checks your tickets, invoices, and KB policies securely via MCP.
                  </p>
                </div>
              </div>
              <div className="aside-step">
                <span className="step-num">3</span>
                <div>
                  <strong>Smart Escalation</strong>
                  <p className="muted">
                    Only escalates unresolved requests to <strong>My Escalated Tickets</strong> for
                    human support.
                  </p>
                </div>
              </div>
            </div>
            <div className="aside-shortcuts">
              <span className="aside-shortcuts-title">Quick Shortcuts</span>
              <div className="btn-row">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setTab("tickets")}
                >
                  View My Tickets
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setTab("invoices")}
                >
                  View Invoices
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setTab("help")}
                >
                  Help Center
                </button>
              </div>
            </div>
          </aside>
        </div>

      {tab === "tickets" && (
        <div className="desk-two-col">
          <div className="panel">
            <div className="panel-head">
              <h3>My Tickets ({ticketPage.totalCount ?? tickets.length})</h3>
              <div className="btn-row">
                <Link href="/tickets" className="btn btn-primary btn-sm">
                  View All Tickets →
                </Link>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => loadTickets()}
                >
                  Refresh
                </button>
              </div>
            </div>
            <div className="list-stack">
              {loadingTickets ? (
                <p className="muted">Loading tickets...</p>
              ) : (
                tickets.length === 0 && <p className="muted">No support tickets yet.</p>
              )}
              {tickets.map((t) => (
                <div
                  key={t.id}
                  role="button"
                  tabIndex={0}
                  className={`ticket-card ${selectedTicket?.id === t.id ? "selected" : ""}`}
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
                  <div className="ticket-meta">
                    <span className={`pill pill-${getStatusTone(t.status)}`}>
                      {formatStatusLabel(t.status)}
                    </span>
                    <span className={`pill pill-${getStatusTone(t.priority)}`}>{t.priority}</span>
                    <span>{t.category}</span>
                    <span>{t.channel}</span>
                  </div>
                </div>
              ))}
            </div>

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
              onPageSizeChange={(n) => loadTickets(null, { pageSize: n })}
              onPrevious={() =>
                loadTickets(null, { cursor: ticketPage.previousCursor, direction: "prev" })
              }
              onNext={() =>
                loadTickets(null, { cursor: ticketPage.nextCursor, direction: "next" })
              }
            />

            <form onSubmit={handleCreateTicket} className="stack-form">
              <h4>Submit New Support Ticket</h4>
              <input
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Subject (e.g. Need invoice copy)"
                required
              />
              <textarea
                rows={2}
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                placeholder="Describe your issue..."
                required
              />
              <div className="btn-row">
                <select value={newCategory} onChange={(e) => setNewCategory(e.target.value)}>
                  <option value="billing">billing</option>
                  <option value="technical">technical</option>
                  <option value="account">account</option>
                  <option value="product">product</option>
                </select>
                <button type="submit" className="btn btn-primary">
                  Raise Ticket
                </button>
              </div>
            </form>
          </div>

          <div className="panel">
            {selectedTicket ? (
              <>
                <div className="panel-head">
                  <div>
                    <div className="btn-row" style={{ marginBottom: 6 }}>
                      <CopyBadge value={selectedTicket.id} label="Ticket ID" />
                      <span className={`pill pill-${getStatusTone(selectedTicket.status)}`}>
                        {formatStatusLabel(selectedTicket.status)}
                      </span>
                      <span className={`pill pill-${getStatusTone(selectedTicket.priority)}`}>
                        {selectedTicket.priority}
                      </span>
                    </div>
                    <h3>{selectedTicket.title}</h3>
                  </div>
                  <div className="btn-row">
                    {selectedTicket.status === "resolved" && (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={handleCloseTicket}
                      >
                        Confirm & Close
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={probeStaffNotes}
                    >
                      Test Staff Notes (403)
                    </button>
                  </div>
                </div>

                <div className="dev-meta-grid">
                  <div className="dev-meta-cell">
                    <span className="dev-meta-label">Requester</span>
                    <div className="dev-meta-value">
                      <strong>{user.full_name}</strong> ({user.email})
                    </div>
                    <CopyBadge value={selectedTicket.customer_id} label="customer_id" />
                  </div>
                  <div className="dev-meta-cell">
                    <span className="dev-meta-label">Routing &amp; Context</span>
                    <div className="dev-meta-value">
                      <code>{selectedTicket.category}</code> · <code>{selectedTicket.channel}</code>
                      {selectedTicket.product_name ? ` · ${selectedTicket.product_name}` : ""}
                    </div>
                    <CopyBadge value={selectedTicket.assigned_agent_id} label="assigned_agent_id" />
                  </div>
                  <div className="dev-meta-cell">
                    <span className="dev-meta-label">Timestamps</span>
                    <div className="dev-meta-value">
                      <div>Created: <code>{formatTimestamp(selectedTicket.created_at)}</code></div>
                      <div>First Resp: <code>{formatTimestamp(selectedTicket.first_response_at)}</code></div>
                      <div>Updated: <code>{formatTimestamp(selectedTicket.updated_at)}</code></div>
                    </div>
                  </div>
                </div>

                {selectedTicket.resolution && (
                  <div className="dev-meta-cell">
                    <span className="dev-meta-label">Resolution</span>
                    <div className="dev-meta-value">{selectedTicket.resolution}</div>
                  </div>
                )}

                <details className="dev-raw-details">
                  <summary>
                    Developer Raw Payload (Ticket + {ticketMessages.length} Messages)
                  </summary>
                  <pre className="code-block">
                    {JSON.stringify({ ticket: selectedTicket, messages: ticketMessages }, null, 2)}
                  </pre>
                </details>

                <p className="ticket-desc">{selectedTicket.description}</p>

                <h4>
                  Conversation with Support (ticket_messages · {messagePage.totalCount ?? ticketMessages.length})
                </h4>
                <div className="thread-box">
                  {loadingMessages ? (
                    <p className="muted">Loading messages...</p>
                  ) : (
                    ticketMessages.length === 0 && (
                      <p className="muted">No messages on this ticket yet.</p>
                    )
                  )}
                  {ticketMessages.map((m) => (
                    <div
                      key={m.id}
                      className={`bubble ${
                        m.sender_type === "customer" ? "bubble-user" : "bubble-assistant"
                      }`}
                    >
                      <div className="bubble-meta">
                        <span>{m.sender_type}</span>
                        <span>{formatTimestamp(m.created_at)}</span>
                      </div>
                      <div>{m.body}</div>
                    </div>
                  ))}
                </div>

                {(messagePage.hasPrevious || messagePage.hasNext) && (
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
                )}

                <form onSubmit={handleReply} className="chat-composer">
                  <input
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder="Reply to your support agent..."
                  />
                  <button type="submit" className="btn btn-primary">
                    Send
                  </button>
                </form>
              </>
            ) : (
              <p className="muted">Select a ticket to view messages.</p>
            )}
          </div>
        </div>
      )}

      {tab === "invoices" && (
        <div className="panel">
          <div className="panel-head">
            <h3>My Invoices ({invoicePage.totalCount ?? invoices.length})</h3>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => loadInvoices()}>
              Refresh
            </button>
          </div>
          <div className="table-wrap">
            {loadingInvoices ? (
              <p className="muted">Loading invoices...</p>
            ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th>Product</th>
                  <th>Status</th>
                  <th>Amount</th>
                  <th>Refunded</th>
                  <th>Invoice ID</th>
                </tr>
              </thead>
              <tbody>
                {invoices.map((inv) => (
                  <tr key={inv.id}>
                    <td>{inv.product_name}</td>
                    <td>
                      <span className={`pill pill-${getStatusTone(inv.status)}`}>
                        {formatStatusLabel(inv.status)}
                      </span>
                    </td>
                    <td>${inv.amount}</td>
                    <td>${inv.refunded_amount}</td>
                    <td>
                      <CopyBadge value={inv.id} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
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
        </div>
      )}

      {tab === "help" && (
        <div className="panel">
          <h3>{brand.name} Public Help Center</h3>
          <form onSubmit={searchKb} className="chat-composer">
            <input
              value={kbQuery}
              onChange={(e) => setKbQuery(e.target.value)}
              placeholder="Search public help articles..."
            />
            <button type="submit" className="btn btn-primary">
              Search
            </button>
          </form>
          <div className="list-stack">
            {kbResults.map((a) => (
              <div key={a.id} className="kb-card">
                <div className="ticket-title">
                  {a.title} <span className="pill">{a.access_level}</span>
                </div>
                <p className="muted">{a.content}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
