"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { downloadTicketExport, fetchTicketsPage } from "../lib/api";
import { formatStatusLabel, getStatusTone } from "../lib/messageFormatter";
import { formatTimestamp, formatUserSafeError } from "../lib/supportHelpers";
import PaginationControls from "./PaginationControls";

function shortRef(item) {
  if (item?.short_id) return item.short_id;
  const raw = String(item?.id || item?.ticket_id || "").trim();
  if (!raw) return "#?";
  return raw.toUpperCase().startsWith("TCK-") ? raw : `#${raw.slice(0, 8)}`;
}

function buildCitationsForItems(items) {
  return (items || [])
    .filter((item) => item && (item.id || item.ticket_id))
    .map((item) => ({
      source_type: "ticket",
      identifier: String(item.id || item.ticket_id),
      short_id: shortRef(item),
      summary: `${shortRef(item)}: ${item.title || "Ticket"}`,
    }));
}

export default function ChatTicketListPanel({
  initialResult,
  token = "",
  isStaff = false,
  onTrace = null,
  onOpenTicket = null,
}) {
  const resultType = initialResult?.type || "";
  const staffAllowed = Boolean(isStaff || initialResult?.is_staff_view);

  const [state, setState] = useState(() => ({
    items: initialResult?.items || [],
    totalCount: initialResult?.total_count ?? null,
    pageSize: Number(initialResult?.page_size || 10),
    rangeStart: Number(
      initialResult?.range_start || (initialResult?.items?.length ? 1 : 0)
    ),
    rangeEnd: Number(
      initialResult?.range_end || (initialResult?.items?.length || 0)
    ),
    hasNext: Boolean(initialResult?.has_next),
    hasPrevious: Boolean(initialResult?.has_previous),
    nextCursor: initialResult?.next_cursor || null,
    previousCursor: initialResult?.previous_cursor || null,
    appliedFilters: initialResult?.applied_filters || {},
    sortOrder: initialResult?.sort_order || "created_at_desc",
    citations:
      Array.isArray(initialResult?.citations) && initialResult.citations.length > 0
        ? initialResult.citations
        : buildCitationsForItems(initialResult?.items || []),
  }));
  const [loading, setLoading] = useState(false);
  const [errMsg, setErrMsg] = useState("");
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    if (!initialResult || initialResult.type !== "ticket_list") return;
    setState({
      items: initialResult.items || [],
      totalCount: initialResult.total_count ?? null,
      pageSize: Number(initialResult.page_size || 10),
      rangeStart: Number(initialResult.range_start || (initialResult.items?.length ? 1 : 0)),
      rangeEnd: Number(initialResult.range_end || (initialResult.items?.length || 0)),
      hasNext: Boolean(initialResult.has_next),
      hasPrevious: Boolean(initialResult.has_previous),
      nextCursor: initialResult.next_cursor || null,
      previousCursor: initialResult.previous_cursor || null,
      appliedFilters: initialResult.applied_filters || {},
      sortOrder: initialResult.sort_order || "created_at_desc",
      citations:
        Array.isArray(initialResult.citations) && initialResult.citations.length > 0
          ? initialResult.citations
          : buildCitationsForItems(initialResult.items || []),
    });
    setErrMsg("");
  }, [initialResult]);

  async function loadBackendPage({
    direction = null,
    cursor = null,
    nextFilters = state.appliedFilters,
    nextSort = state.sortOrder,
    nextPageSize = state.pageSize,
  }) {
    if (!token || loading) return;
    setLoading(true);
    setErrMsg("");
    try {
      let offset = 0;
      if (direction === "next") {
        offset = Math.max(0, state.rangeEnd);
      } else if (direction === "prev") {
        offset = Math.max(0, state.rangeStart - 1 - nextPageSize);
      }
      const data = await fetchTicketsPage({
        token,
        onTrace,
        query: nextFilters?.query || undefined,
        status: nextFilters?.status || undefined,
        priority: nextFilters?.priority || undefined,
        category: nextFilters?.category || undefined,
        channel: nextFilters?.channel || undefined,
        assigned_agent_id: nextFilters?.assigned_agent_id || undefined,
        unassigned: nextFilters?.unassigned_only || undefined,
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
      const filtersChanged = nextFilters !== state.appliedFilters;
      const totalCount = isArrayPayload
        ? filtersChanged
          ? null
          : state.totalCount
        : data?.total_count ?? null;
      const hasPrevious = isArrayPayload ? offset > 0 : Boolean(data?.has_previous);
      const hasNext = isArrayPayload
        ? typeof totalCount === "number"
          ? rangeEnd < totalCount
          : count >= nextPageSize
        : Boolean(data?.has_next);

      setState({
        items,
        totalCount,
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
        appliedFilters: (!isArrayPayload && data?.applied_filters) || nextFilters,
        sortOrder: (!isArrayPayload && data?.sort_order) || nextSort,
        citations: buildCitationsForItems(items),
      });
    } catch (err) {
      setErrMsg(formatUserSafeError(err));
    } finally {
      setLoading(false);
    }
  }

  if (!initialResult) return null;

  if (resultType === "ticket_count") {
    return (
      <div className="chat-structured-card">
        <div className="chat-structured-head">
          <span className="pill pill-blue">Authorized Ticket Count</span>
          <Link href="/tickets" className="btn btn-ghost btn-sm">
            View All Tickets →
          </Link>
        </div>
        <div className="chat-metric-big">
          {typeof initialResult.total_count === "number"
            ? `${initialResult.total_count} matching ticket${initialResult.total_count === 1 ? "" : "s"}`
            : "Count timed out · more matching tickets exist"}
        </div>
      </div>
    );
  }

  if (resultType === "ticket_summary" || resultType === "page_summary") {
    const isPage = resultType === "page_summary";
    return (
      <div className="chat-structured-card">
        <div className="chat-structured-head">
          <span className={`pill ${isPage ? "pill-amber" : "pill-blue"}`}>
            {isPage ? "Displayed Page Summary" : "Database Aggregate Summary"}
          </span>
          <Link href="/tickets" className="btn btn-ghost btn-sm">
            View All Tickets →
          </Link>
        </div>
        <div className="chat-metric-sub">
          {isPage
            ? `Covers ${initialResult.page_item_count || 0} tickets on page (${initialResult.range_start}–${initialResult.range_end}${typeof initialResult.total_count === "number" ? ` of ${initialResult.total_count}` : ""})`
            : `Aggregated across all ${initialResult.total_count ?? "matching"} authorized tickets`}
        </div>
        <div className="summary-pill-grid">
          {Object.entries(initialResult.by_status || {}).map(([k, v]) => (
            <span key={`st:${k}`} className={`pill pill-${getStatusTone(k)}`}>
              {formatStatusLabel(k)}: {v}
            </span>
          ))}
          {Object.entries(initialResult.by_priority || {}).map(([k, v]) => (
            <span key={`pr:${k}`} className={`pill pill-${getStatusTone(k)}`}>
              {k}: {v}
            </span>
          ))}
        </div>
      </div>
    );
  }

  if (resultType === "ticket_detail" && initialResult.ticket) {
    const t = initialResult.ticket;
    return (
      <div className="chat-structured-card">
        <div className="chat-structured-head">
          <div className="btn-row">
            <code className="ai-ticket-id">{shortRef(t)}</code>
            <span className={`pill pill-${getStatusTone(t.status)}`}>
              {formatStatusLabel(t.status)}
            </span>
            <span className={`pill pill-${getStatusTone(t.priority)}`}>{t.priority}</span>
          </div>
          {onOpenTicket && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => onOpenTicket(t.id)}
            >
              Inspect Ticket →
            </button>
          )}
        </div>
        <div className="ai-ticket-title" style={{ marginTop: 6 }}>
          {t.title}
        </div>
        {staffAllowed && (t.customer_name || t.customer_email) && (
          <div className="muted" style={{ fontSize: "0.8rem", marginTop: 4 }}>
            Customer: {t.customer_name}
            {t.customer_email ? ` (${t.customer_email})` : ""}
          </div>
        )}
        {t.description && (
          <p className="ai-para" style={{ marginTop: 6 }}>
            {t.description}
          </p>
        )}
      </div>
    );
  }

  if (resultType === "ticket_export") {
    return (
      <div className="chat-structured-card">
        <div className="chat-structured-head">
          <span className="pill pill-green">Bounded Stream Export Ready</span>
          <div className="btn-row">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!token || exporting}
              onClick={async () => {
                setExporting(true);
                try {
                  await downloadTicketExport({
                    token,
                    format: initialResult.format || "csv",
                    onTrace,
                    ...(initialResult.applied_filters || {}),
                    sort_order: initialResult.sort_order || "created_at_desc",
                  });
                } catch (err) {
                  setErrMsg(formatUserSafeError(err));
                } finally {
                  setExporting(false);
                }
              }}
            >
              {exporting ? "Exporting..." : `Download ${(initialResult.format || "csv").toUpperCase()}`}
            </button>
            <Link href="/tickets" className="btn btn-ghost btn-sm">
              View All Tickets →
            </Link>
          </div>
        </div>
        {errMsg && <div className="alert-error">{errMsg}</div>}
      </div>
    );
  }

  if (resultType !== "ticket_list") {
    return null;
  }

  return (
    <div className="chat-structured-card">
      <div className="chat-structured-head">
        <div>
          <span className="pill pill-blue">
            {typeof state.totalCount === "number"
              ? `${state.totalCount} Total Ticket${state.totalCount === 1 ? "" : "s"}`
              : state.hasNext
                ? "Tickets (More Results Exist)"
                : `${state.items.length} Ticket${state.items.length === 1 ? "" : "s"}`}
          </span>
        </div>
        <Link href="/tickets" className="btn btn-primary btn-sm">
          View All Tickets →
        </Link>
      </div>

      {/* Inline filter & sort controls calling Backend directly (0 LLM calls) */}
      <div className="chat-filter-row">
        <select
          aria-label="Filter ticket status"
          value={state.appliedFilters?.status || ""}
          disabled={!token || loading}
          onChange={(e) => {
            const nextFilters = { ...state.appliedFilters, status: e.target.value || undefined };
            loadBackendPage({ nextFilters });
          }}
        >
          <option value="">All statuses</option>
          <option value="open">Open</option>
          <option value="in_progress">In Progress</option>
          <option value="resolved">Resolved</option>
          <option value="closed">Closed</option>
        </select>

        <select
          aria-label="Filter ticket priority"
          value={state.appliedFilters?.priority || ""}
          disabled={!token || loading}
          onChange={(e) => {
            const nextFilters = { ...state.appliedFilters, priority: e.target.value || undefined };
            loadBackendPage({ nextFilters });
          }}
        >
          <option value="">All priorities</option>
          <option value="urgent">Urgent</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
        </select>

        <select
          aria-label="Sort tickets"
          value={state.sortOrder}
          disabled={!token || loading}
          onChange={(e) => loadBackendPage({ nextSort: e.target.value })}
        >
          <option value="created_at_desc">Newest first</option>
          <option value="created_at_asc">Oldest first</option>
          <option value="updated_at_desc">Recently updated</option>
        </select>
      </div>

      {errMsg && <div className="alert-error">{errMsg}</div>}

      {loading ? (
        <div className="empty-box">Loading tickets page...</div>
      ) : state.items.length === 0 ? (
        <div className="empty-box">No tickets match the selected filters.</div>
      ) : (
        <div className="ai-ticket-list">
          {state.items.map((item, idx) => {
            const ticketId = item.id || item.ticket_id;
            const statusTone = getStatusTone(item.status);
            const prioTone = getStatusTone(item.priority);
            const content = (
              <>
                <div className="ai-ticket-top">
                  <span className="ordinal-chip">#{idx + 1}</span>
                  <code className="ai-ticket-id">{shortRef(item)}</code>
                  <span className={`pill pill-${statusTone}`}>
                    {formatStatusLabel(item.status)}
                  </span>
                  <span className={`pill pill-${prioTone}`}>{item.priority}</span>
                  {item.created_at && (
                    <span className="ticket-ts">{formatTimestamp(item.created_at)}</span>
                  )}
                </div>
                <div className="ai-ticket-title">{item.title}</div>
                {staffAllowed && (item.customer_name || item.customer_email) && (
                  <div className="muted" style={{ fontSize: "0.78rem" }}>
                    Customer: {item.customer_name || "Customer"}
                    {item.customer_email ? ` · ${item.customer_email}` : ""}
                  </div>
                )}
              </>
            );

            return onOpenTicket ? (
              <button
                key={ticketId || idx}
                type="button"
                className="ai-ticket-item ai-ticket-clickable"
                onClick={() => onOpenTicket(ticketId)}
              >
                {content}
              </button>
            ) : (
              <div key={ticketId || idx} className="ai-ticket-item">
                {content}
              </div>
            );
          })}
        </div>
      )}

      <PaginationControls
        compact
        totalCount={state.totalCount}
        returnedCount={state.items.length}
        rangeStart={state.rangeStart}
        rangeEnd={state.rangeEnd}
        hasNext={state.hasNext}
        hasPrevious={state.hasPrevious}
        loading={loading}
        pageSize={state.pageSize}
        onPageSizeChange={
          token
            ? (newSize) => loadBackendPage({ nextPageSize: newSize })
            : null
        }
        onPrevious={() =>
          loadBackendPage({ direction: "prev", cursor: state.previousCursor })
        }
        onNext={() =>
          loadBackendPage({ direction: "next", cursor: state.nextCursor })
        }
      />

      {state.citations.length > 0 && (
        <div className="ai-refs">
          <span className="ai-refs-label">
            Sources ({state.citations.length})
          </span>
          {state.citations.map((ref, idx) => (
            <button
              key={`${ref.identifier || idx}`}
              type="button"
              className="ref-chip ref-chip-clickable"
              disabled={!onOpenTicket}
              onClick={() => onOpenTicket && onOpenTicket(ref.identifier)}
            >
              ticket {ref.short_id || shortRef({ id: ref.identifier })}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
