"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import CopyBadge from "../../components/CopyBadge";
import PaginationControls from "../../components/PaginationControls";
import {
  apiRequest,
  downloadTicketExport,
  fetchTicketsPage,
  getBrandForOrg,
} from "../../lib/api";
import { formatStatusLabel, getStatusTone } from "../../lib/messageFormatter";
import { formatTimestamp, formatUserSafeError } from "../../lib/supportHelpers";

export default function AllTicketsPage() {
  const [token, setToken] = useState("");
  const [user, setUser] = useState(null);
  const [authError, setAuthError] = useState("");
  const [loadingAuth, setLoadingAuth] = useState(true);

  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [priorityFilter, setPriorityFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [channelFilter, setChannelFilter] = useState("");
  const [unassignedOnly, setUnassignedOnly] = useState(false);
  const [createdAfter, setCreatedAfter] = useState("");
  const [createdBefore, setCreatedBefore] = useState("");
  const [sortOrder, setSortOrder] = useState("created_at_desc");
  const [pageSize, setPageSize] = useState(10);

  const [pageState, setPageState] = useState({
    items: [],
    totalCount: null,
    pageSize: 10,
    rangeStart: 0,
    rangeEnd: 0,
    hasNext: false,
    hasPrevious: false,
    nextCursor: null,
    previousCursor: null,
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [exporting, setExporting] = useState(false);

  const [selectedTicket, setSelectedTicket] = useState(null);
  const [messages, setMessages] = useState([]);
  const [messagesMeta, setMessagesMeta] = useState({
    totalCount: null,
    hasNext: false,
    hasPrevious: false,
    nextCursor: null,
    previousCursor: null,
  });
  const [notes, setNotes] = useState([]);
  const [detailLoading, setDetailLoading] = useState(false);

  const isStaff = Boolean(
    user &&
      Array.isArray(user.permissions) &&
      (user.permissions.includes("*") || user.permissions.includes("ticket.read:org"))
  );
  const canReadNotes = Boolean(
    user &&
      Array.isArray(user.permissions) &&
      (user.permissions.includes("*") || user.permissions.includes("ticket.note:read"))
  );

  useEffect(() => {
    let cancelled = false;
    async function bootstrap() {
      const saved = typeof window !== "undefined" ? localStorage.getItem("support_ai_token") : "";
      if (!saved) {
        setAuthError("Please sign in on the main Support Portal before viewing tickets.");
        setLoadingAuth(false);
        return;
      }
      setToken(saved);
      try {
        const me = await apiRequest("/api/v1/auth/me", { token: saved });
        if (!cancelled) setUser(me);
      } catch (err) {
        if (!cancelled) setAuthError(formatUserSafeError(err));
      } finally {
        if (!cancelled) setLoadingAuth(false);
      }
    }
    bootstrap();
    return () => {
      cancelled = true;
    };
  }, []);

  async function loadPage({
    direction = null,
    cursor = null,
    nextPageSize = pageSize,
    nextSort = sortOrder,
  } = {}) {
    if (!token) return;
    setLoading(true);
    setError("");
    try {
      let offset = 0;
      if (direction === "next") {
        offset = Math.max(0, pageState.rangeEnd);
      } else if (direction === "prev") {
        offset = Math.max(0, pageState.rangeStart - 1 - nextPageSize);
      }
      const data = await fetchTicketsPage({
        token,
        query: query.trim() || undefined,
        status: statusFilter || undefined,
        priority: priorityFilter || undefined,
        category: categoryFilter || undefined,
        channel: channelFilter || undefined,
        unassigned: isStaff && unassignedOnly ? true : undefined,
        created_after: createdAfter ? new Date(createdAfter).toISOString() : undefined,
        created_before: createdBefore ? new Date(createdBefore).toISOString() : undefined,
        sort_order: nextSort,
        page_size: nextPageSize,
        limit: nextPageSize,
        offset,
        cursor: cursor || undefined,
      });
      const isArrayPayload = Array.isArray(data);
      const items = isArrayPayload ? data : Array.isArray(data?.items) ? data.items : [];
      const count = items.length;
      const rangeStart = count > 0 ? offset + 1 : 0;
      const rangeEnd = count > 0 ? offset + count : 0;
      const hasPrevious = isArrayPayload ? offset > 0 : Boolean(data?.has_previous);
      const hasNext = isArrayPayload ? count >= nextPageSize : Boolean(data?.has_next);
      setPageState({
        items,
        totalCount: isArrayPayload ? null : data?.total_count ?? null,
        pageSize: Number((!isArrayPayload && data?.page_size) || nextPageSize),
        rangeStart,
        rangeEnd,
        hasNext,
        hasPrevious,
        nextCursor: isArrayPayload
          ? hasNext
            ? `offset:${offset + count}`
            : null
          : data?.next_cursor || null,
        previousCursor: isArrayPayload
          ? hasPrevious
            ? `offset:${Math.max(0, offset - nextPageSize)}`
            : null
          : data?.previous_cursor || null,
      });
    } catch (err) {
      setError(formatUserSafeError(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (token && user) {
      loadPage({ cursor: null });
    }
  }, [token, user, statusFilter, priorityFilter, categoryFilter, channelFilter, unassignedOnly, sortOrder, pageSize]);

  async function inspectTicket(ticket, msgCursor = null) {
    setSelectedTicket(ticket);
    setDetailLoading(true);
    try {
      const msgUrl = `/api/v1/tickets/${ticket.id}/messages?page_size=20${
        msgCursor ? `&cursor=${encodeURIComponent(msgCursor)}` : ""
      }`;
      const [msgData, notesData] = await Promise.all([
        apiRequest(msgUrl, { token }),
        canReadNotes
          ? apiRequest(`/api/v1/tickets/${ticket.id}/notes?page_size=20`, { token }).catch(() => ({
              items: [],
            }))
          : Promise.resolve({ items: [] }),
      ]);
      setMessages(msgData?.items || []);
      setMessagesMeta({
        totalCount: msgData?.total_count ?? null,
        hasNext: Boolean(msgData?.has_next),
        hasPrevious: Boolean(msgData?.has_previous),
        nextCursor: msgData?.next_cursor || null,
        previousCursor: msgData?.previous_cursor || null,
      });
      setNotes(notesData?.items || []);
    } catch (err) {
      setError(formatUserSafeError(err));
    } finally {
      setDetailLoading(false);
    }
  }

  async function handleExport(fmt) {
    if (!token || exporting) return;
    setExporting(true);
    setError("");
    try {
      await downloadTicketExport({
        token,
        format: fmt,
        query: query.trim() || undefined,
        status: statusFilter || undefined,
        priority: priorityFilter || undefined,
        category: categoryFilter || undefined,
        channel: channelFilter || undefined,
        unassigned: isStaff && unassignedOnly ? true : undefined,
        sort_order: sortOrder,
      });
    } catch (err) {
      setError(formatUserSafeError(err));
    } finally {
      setExporting(false);
    }
  }

  if (loadingAuth) {
    return (
      <div className="container" style={{ padding: 24 }}>
        <div className="panel">Loading ticket management workspace...</div>
      </div>
    );
  }

  if (authError || !user) {
    return (
      <div className="container" style={{ padding: 24 }}>
        <div className="panel">
          <div className="alert-error">{authError || "Authentication required."}</div>
          <Link href="/" className="btn btn-primary" style={{ marginTop: 12, display: "inline-block" }}>
            ← Go to Sign In
          </Link>
        </div>
      </div>
    );
  }

  const brand = getBrandForOrg(user.org_id);

  return (
    <div className="container" style={{ padding: "18px 20px" }}>
      <div className="topbar">
        <div className="brand-lockup">
          <div className="brand-badge">{brand.badge}</div>
          <div>
            <h1>All Support Tickets · {brand.name}</h1>
            <div className="muted" style={{ fontSize: "0.84rem" }}>
              Server-side keyset pagination · Role: {user.role}
            </div>
          </div>
        </div>
        <div className="btn-row">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={exporting}
            onClick={() => handleExport("csv")}
          >
            {exporting ? "Exporting..." : "Export CSV"}
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={exporting}
            onClick={() => handleExport("json")}
          >
            Export JSON
          </button>
          <Link href="/" className="btn btn-primary btn-sm">
            ← Back to Workspace
          </Link>
        </div>
      </div>

      {error && <div className="alert-error" style={{ marginBottom: 12 }}>{error}</div>}

      <div className="panel" style={{ marginBottom: 14 }}>
        <form
          className="advanced-filter-grid"
          onSubmit={(e) => {
            e.preventDefault();
            loadPage({ cursor: null });
          }}
        >
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search subject or description..."
          />
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="">All statuses</option>
            <option value="open">Open</option>
            <option value="in_progress">In Progress</option>
            <option value="resolved">Resolved</option>
            <option value="closed">Closed</option>
          </select>
          <select value={priorityFilter} onChange={(e) => setPriorityFilter(e.target.value)}>
            <option value="">All priorities</option>
            <option value="urgent">Urgent / Critical</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>
          <select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
            <option value="">All categories</option>
            <option value="billing">Billing</option>
            <option value="technical">Technical</option>
            <option value="account">Account</option>
            <option value="product">Product</option>
            <option value="security">Security</option>
            <option value="general">General</option>
          </select>
          <select value={channelFilter} onChange={(e) => setChannelFilter(e.target.value)}>
            <option value="">All channels</option>
            <option value="web">Web</option>
            <option value="chat">Chat</option>
            <option value="email">Email</option>
            <option value="phone">Phone</option>
          </select>
          <select value={sortOrder} onChange={(e) => setSortOrder(e.target.value)}>
            <option value="created_at_desc">Newest first</option>
            <option value="created_at_asc">Oldest first</option>
            <option value="updated_at_desc">Recently updated</option>
            <option value="updated_at_asc">Least recently updated</option>
          </select>
          <input
            type="date"
            aria-label="Created after"
            value={createdAfter}
            onChange={(e) => setCreatedAfter(e.target.value)}
          />
          <input
            type="date"
            aria-label="Created before"
            value={createdBefore}
            onChange={(e) => setCreatedBefore(e.target.value)}
          />
          {isStaff && (
            <label className="telemetry-check" style={{ color: "#334155" }}>
              <input
                type="checkbox"
                checked={unassignedOnly}
                onChange={(e) => setUnassignedOnly(e.target.checked)}
              />
              Unassigned only
            </label>
          )}
          <div className="btn-row">
            <button type="submit" className="btn btn-primary btn-sm" disabled={loading}>
              Apply
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setQuery("");
                setStatusFilter("");
                setPriorityFilter("");
                setCategoryFilter("");
                setChannelFilter("");
                setUnassignedOnly(false);
                setCreatedAfter("");
                setCreatedBefore("");
                setSortOrder("created_at_desc");
              }}
            >
              Reset
            </button>
          </div>
        </form>
      </div>

      <div className={selectedTicket ? "desk-two-col" : ""}>
        <div className="panel">
          <PaginationControls
            totalCount={pageState.totalCount}
            returnedCount={pageState.items.length}
            rangeStart={pageState.rangeStart}
            rangeEnd={pageState.rangeEnd}
            hasNext={pageState.hasNext}
            hasPrevious={pageState.hasPrevious}
            loading={loading}
            pageSize={pageSize}
            onPageSizeChange={(n) => setPageSize(n)}
            onPrevious={() => loadPage({ direction: "prev", cursor: pageState.previousCursor })}
            onNext={() => loadPage({ direction: "next", cursor: pageState.nextCursor })}
          />

          <div className="table-wrap" style={{ marginTop: 10 }}>
            {loading ? (
              <div className="empty-box">Loading tickets...</div>
            ) : pageState.items.length === 0 ? (
              <div className="empty-box">No tickets match the current filters.</div>
            ) : (
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Ref</th>
                    <th>Subject</th>
                    <th>Status</th>
                    <th>Priority</th>
                    <th>Category</th>
                    {isStaff && <th>Customer</th>}
                    <th>Created</th>
                  </tr>
                </thead>
                <tbody>
                  {pageState.items.map((t) => (
                    <tr
                      key={t.id}
                      className={selectedTicket?.id === t.id ? "row-selected" : ""}
                      style={{ cursor: "pointer" }}
                      onClick={() => inspectTicket(t)}
                    >
                      <td>
                        <CopyBadge value={t.id} short label="TKT" />
                      </td>
                      <td>
                        <strong>{t.title}</strong>
                      </td>
                      <td>
                        <span className={`pill pill-${getStatusTone(t.status)}`}>
                          {formatStatusLabel(t.status)}
                        </span>
                      </td>
                      <td>
                        <span className={`pill pill-${getStatusTone(t.priority)}`}>{t.priority}</span>
                      </td>
                      <td>{t.category}</td>
                      {isStaff && (
                        <td>
                          <div>{t.customer_name || "Customer"}</div>
                          {t.customer_email && (
                            <div className="muted" style={{ fontSize: "0.75rem" }}>
                              {t.customer_email}
                            </div>
                          )}
                        </td>
                      )}
                      <td>{formatTimestamp(t.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>

        {selectedTicket && (
          <div className="panel">
            <div className="panel-head">
              <div>
                <CopyBadge value={selectedTicket.id} short label="Ticket" />
                <h3 style={{ marginTop: 6 }}>{selectedTicket.title}</h3>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setSelectedTicket(null)}
              >
                Close
              </button>
            </div>
            <p className="muted" style={{ marginBottom: 10 }}>
              {selectedTicket.description}
            </p>
            {isStaff && (selectedTicket.customer_name || selectedTicket.customer_email) && (
              <div className="notes-box" style={{ marginBottom: 10 }}>
                <strong>Customer:</strong> {selectedTicket.customer_name}{" "}
                {selectedTicket.customer_email && `(${selectedTicket.customer_email})`}
              </div>
            )}
            {detailLoading ? (
              <div className="empty-box">Loading messages...</div>
            ) : (
              <>
                <h4>Messages ({messagesMeta.totalCount ?? messages.length})</h4>
                <div className="list-stack" style={{ marginBottom: 10 }}>
                  {messages.length === 0 ? (
                    <p className="muted">No messages yet.</p>
                  ) : (
                    messages.map((m) => (
                      <div key={m.id} className="kb-card">
                        <div className="ticket-card-top">
                          <span className="pill">{m.sender_type}</span>
                          <span className="ticket-ts">{formatTimestamp(m.created_at)}</span>
                        </div>
                        <div style={{ marginTop: 4 }}>{m.body}</div>
                      </div>
                    ))
                  )}
                </div>
                {(messagesMeta.hasPrevious || messagesMeta.hasNext) && (
                  <PaginationControls
                    compact
                    totalCount={messagesMeta.totalCount}
                    returnedCount={messages.length}
                    hasNext={messagesMeta.hasNext}
                    hasPrevious={messagesMeta.hasPrevious}
                    onPrevious={() => inspectTicket(selectedTicket, messagesMeta.previousCursor)}
                    onNext={() => inspectTicket(selectedTicket, messagesMeta.nextCursor)}
                  />
                )}
                {canReadNotes && notes.length > 0 && (
                  <div style={{ marginTop: 12 }}>
                    <h4>Private Internal Notes ({notes.length})</h4>
                    <div className="list-stack">
                      {notes.map((n) => (
                        <div key={n.id} className="notes-box">
                          <div className="ticket-ts">{formatTimestamp(n.created_at)}</div>
                          <div>{n.note}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
