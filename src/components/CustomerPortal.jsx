"use client";

import { useEffect, useState } from "react";
import { apiRequest } from "../lib/api";
import { formatTimestamp, formatUserSafeError } from "../lib/supportHelpers";
import { formatStatusLabel, getStatusTone } from "../lib/messageFormatter";
import ChatWidget from "./ChatWidget";
import CopyBadge from "./CopyBadge";

export default function CustomerPortal({ token, user, brand, onTrace, onSseEvent }) {
  const [tab, setTab] = useState("chat");
  const [tickets, setTickets] = useState([]);
  const [selectedTicket, setSelectedTicket] = useState(null);
  const [ticketMessages, setTicketMessages] = useState([]);
  const [replyText, setReplyText] = useState("");
  const [invoices, setInvoices] = useState([]);
  const [kbQuery, setKbQuery] = useState("refund");
  const [kbResults, setKbResults] = useState([]);
  const [newTitle, setNewTitle] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newCategory, setNewCategory] = useState("billing");
  const [error, setError] = useState("");
  const [submittingTicket, setSubmittingTicket] = useState(false);
  const [submittingReply, setSubmittingReply] = useState(false);
  const [submittingClose, setSubmittingClose] = useState(false);

  async function loadTickets(targetId = null) {
    setError("");
    try {
      const rows = await apiRequest("/api/v1/tickets?limit=30", { token, onTrace });
      setTickets(rows);
      const idToSelect = targetId || selectedTicket?.id;
      if (idToSelect) {
        const found = rows.find((t) => t.id === idToSelect);
        if (found) await openTicket(found);
      } else if (rows.length > 0) {
        await openTicket(rows[0]);
      }
    } catch (err) {
      setError(`${err.code}: ${err.message}`);
    }
  }

  async function openTicket(ticket) {
    setSelectedTicket(ticket);
    setError("");
    try {
      const msgs = await apiRequest(`/api/v1/tickets/${ticket.id}/messages`, {
        token,
        onTrace,
      });
      setTicketMessages(msgs);
    } catch (err) {
      setError(`${err.code}: ${err.message}`);
    }
  }

  async function loadInvoices() {
    setError("");
    try {
      const rows = await apiRequest("/api/v1/invoices?limit=25", { token, onTrace });
      setInvoices(rows);
    } catch (err) {
      setError(`${err.code}: ${err.message}`);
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
              <h3>My Tickets ({tickets.length})</h3>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => loadTickets()}
              >
                Refresh
              </button>
            </div>
            <div className="list-stack">
              {tickets.length === 0 && <p className="muted">No support tickets yet.</p>}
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

                <h4>Conversation with Support (ticket_messages · {ticketMessages.length})</h4>
                <div className="thread-box">
                  {ticketMessages.length === 0 && (
                    <p className="muted">No messages on this ticket yet.</p>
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
            <h3>My Invoices ({invoices.length})</h3>
            <button type="button" className="btn btn-ghost btn-sm" onClick={loadInvoices}>
              Refresh
            </button>
          </div>
          <div className="table-wrap">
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
          </div>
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
