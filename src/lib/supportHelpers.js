export const VALID_TICKET_TRANSITIONS = {
  open: ["in_progress", "resolved", "closed"],
  in_progress: ["resolved", "closed", "open"],
  resolved: ["closed", "in_progress"],
  closed: ["in_progress"],
};

export function getAllowedTicketTransitions(currentStatus, isStaff = true) {
  const normalized = String(currentStatus || "").toLowerCase();
  if (!isStaff) {
    return normalized === "resolved" ? ["closed"] : [];
  }
  return VALID_TICKET_TRANSITIONS[normalized] || [];
}

export function buildChatRequestBody({ message, mode = "customer", threadId = "", boundTicketId = "" }) {
  const resolvedMode = mode === "copilot" ? "copilot" : "customer";
  return {
    message,
    mode: resolvedMode,
    thread_id: threadId || null,
    ticket_id: boundTicketId || null,
  };
}

export function parseHitlRequiredEvent(data, activeJob = null, fallbackTicketId = "") {
  if (!data || typeof data !== "object") {
    return { valid: false, error: "Malformed HITL event payload." };
  }
  const invoiceId = data.invoice_id ? String(data.invoice_id).trim() : "";
  const amount = data.amount !== undefined && data.amount !== null ? String(data.amount).trim() : "";
  if (!invoiceId || !amount) {
    return { valid: false, error: "HITL event is missing required invoice_id or amount." };
  }

  const executionId = data.execution_id ? String(data.execution_id).trim() : null;
  const threadId = data.thread_id
    ? String(data.thread_id).trim()
    : activeJob?.thread_id
      ? String(activeJob.thread_id).trim()
      : null;
  const jobId = data.job_id
    ? String(data.job_id).trim()
    : activeJob?.job_id
      ? String(activeJob.job_id).trim()
      : null;
  const mode = data.mode || activeJob?.mode || null;

  return {
    valid: true,
    pending: {
      invoice_id: invoiceId,
      amount,
      execution_id: executionId,
      thread_id: threadId,
      job_id: jobId,
      mode: mode === "copilot" ? "copilot" : mode === "customer" ? "customer" : null,
      reason: data.reason ? String(data.reason).trim() : null,
      idempotency_key: data.idempotency_key ? String(data.idempotency_key).trim() : null,
      message: data.message ? String(data.message).trim() : "Refund requires Org Admin approval.",
      ticket_id: fallbackTicketId || null,
      status: "pending",
    },
  };
}

export function buildApproveRefundBody(pending, reasonOverride = "") {
  const body = { amount: String(pending.amount) };
  if (pending.job_id) body.job_id = pending.job_id;
  if (pending.execution_id) body.execution_id = pending.execution_id;
  if (pending.thread_id) body.thread_id = pending.thread_id;
  if (pending.mode) body.mode = pending.mode;
  const reason = (reasonOverride || pending.reason || "").trim();
  if (reason.length >= 3) body.reason = reason;
  if (pending.idempotency_key && pending.idempotency_key.length >= 8) {
    body.idempotency_key = pending.idempotency_key;
  }
  return body;
}

export function buildRejectRefundBody(pending, reasonInput = "") {
  const reason = (reasonInput || "").trim();
  const body = {
    amount: String(pending.amount),
    reason: reason.length >= 3 ? reason : "Rejected by Org Admin",
  };
  if (pending.job_id) body.job_id = pending.job_id;
  if (pending.execution_id) body.execution_id = pending.execution_id;
  if (pending.thread_id) body.thread_id = pending.thread_id;
  if (pending.mode) body.mode = pending.mode;
  return body;
}

export function formatUserSafeError(err) {
  if (!err) return "An unexpected error occurred.";
  const status = err.status;
  const code = err.code || (status ? `HTTP_${status}` : "ERR");
  const msg = String(err.message || "Request failed").replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, "[REDACTED]");
  if (status === 401) return "UNAUTHORIZED (401): Your session has expired. Please sign in again.";
  if (status === 403) return `FORBIDDEN (403): ${msg}`;
  if (status === 404) return `NOT_FOUND (404): ${msg}`;
  if (status === 409) return `CONFLICT (409): ${msg}`;
  if (status === 422 || status === 400) return `${code} (${status}): ${msg}`;
  if (status === 429) return "RATE_LIMITED (429): Too many requests. Please wait a moment and try again.";
  if (status >= 500) return `SERVICE_UNAVAILABLE (${status}): The service is temporarily unavailable.`;
  return `${code}: ${msg}`;
}

export function formatShortId(value, length = 8) {
  if (value === null || value === undefined) return "-";
  const str = String(value).trim();
  if (!str) return "-";
  return str.length <= length ? str : str.slice(0, length);
}

export function formatTimestamp(value) {
  if (!value) return "-";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(
    d.getUTCHours()
  )}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} UTC`;
}

export function buildCustomerMap(customers) {
  const map = {};
  if (!Array.isArray(customers)) return map;
  for (const c of customers) {
    if (c && c.id) {
      map[String(c.id)] = c;
    }
  }
  return map;
}

export function resolveCustomerInfo(ticket, customerMap = {}) {
  const customerId = ticket?.customer_id ? String(ticket.customer_id) : "";
  const matched =
    (customerId && customerMap && customerMap[customerId]) || null;
  const fallbackName = ticket?.customer_name || (customerId ? `Customer ${formatShortId(customerId)}` : "Unknown customer");
  return {
    id: customerId,
    name: matched?.full_name || fallbackName,
    email: matched?.email || ticket?.customer_email || "",
    phone: matched?.phone || "",
    resolved: Boolean(matched || ticket?.customer_name),
  };
}

export function buildTraceCurl(trace, apiBase = "") {
  if (!trace || !trace.path) return "";
  const method = String(trace.method || "GET").toUpperCase();
  const base = String(apiBase || "").replace(/\/+$/, "");
  const url = trace.path.startsWith("http") ? trace.path : `${base}${trace.path}`;
  const parts = [`curl -i -X ${method} "${url}"`, `-H "Authorization: Bearer <YOUR_JWT>"`];
  if (trace.requestBody && typeof trace.requestBody === "object") {
    const json = JSON.stringify(trace.requestBody).replace(/'/g, "'\\''");
    parts.push(`-H "Content-Type: application/json"`, `-d '${json}'`);
  } else if (typeof trace.requestBody === "string" && trace.requestBody && !trace.requestBody.startsWith("[")) {
    const escaped = trace.requestBody.replace(/'/g, "'\\''");
    parts.push(`-d '${escaped}'`);
  }
  return parts.join(" \\\n  ");
}
