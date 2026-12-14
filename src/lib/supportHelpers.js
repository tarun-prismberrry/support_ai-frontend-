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
