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

export function redactSecretsInText(text) {
  if (!text) return "";
  let cleaned = String(text);
  cleaned = cleaned.replace(
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/gi,
    "[REDACTED]"
  );
  cleaned = cleaned.replace(
    /\b(?:postgres(?:ql)?(?:\+asyncpg|\+psycopg)?|mysql|redis|mongodb(?:\+srv)?|amqp):\/\/[^:/\s]+:[^@\s]+@[^\s]+/gi,
    "[REDACTED]"
  );
  cleaned = cleaned.replace(
    /\b(authorization\s*[:=]\s*(?:bearer\s+)?)([A-Za-z0-9._~+/=-]{6,})/gi,
    (m, p1, val) => (val.toLowerCase() === "bearer" ? m : `${p1}[REDACTED]`)
  );
  cleaned = cleaned.replace(
    /\bbearer\s+([A-Za-z0-9._~+/=-]{6,})/gi,
    (m, tok) => (["<token>", "token", "your_token", "redacted"].includes(tok.toLowerCase()) ? m : "Bearer [REDACTED]")
  );
  cleaned = cleaned.replace(/\beyJ[A-Za-z0-9_-]{3,}\.[A-Za-z0-9_-]{3,}\.[A-Za-z0-9_-]{2,}\b/g, "[REDACTED]");
  cleaned = cleaned.replace(
    /\b(?:sk_(?:live|test)_[A-Za-z0-9]{10,}|pk_(?:live|test)_[A-Za-z0-9]{10,}|gsk_[A-Za-z0-9]{12,}|gh[pousr]_[A-Za-z0-9]{12,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,})\b/g,
    "[REDACTED]"
  );
  cleaned = cleaned.replace(
    /(\b(?:my\s+)?(?:bearer\s+token|access[\s_-]?token|refresh[\s_-]?token|auth(?:orization)?[\s_-]?token|api[\s_-]?key|secret[\s_-]?(?:key|token)|client[\s_-]?secret|private[\s_-]?key|password|passwd|pwd|jwt|token)\b(?:\s*(?:is|equals|=|:)\s*|\s+[:=]\s*))("[^"]*"|'[^']*'|\[[^\]]+\]|[^\s,;.!?]+)/gi,
    (m, prefix, val) => {
      const stripped = val.replace(/^["']|["']$/g, "").toLowerCase();
      if (["token", "access_token", "your_token", "redacted", "[redacted]", "expired", "missing", "invalid"].includes(stripped)) {
        return m;
      }
      return `${prefix}[REDACTED]`;
    }
  );
  return cleaned;
}

export function formatUserSafeError(err) {
  if (!err) return "An unexpected error occurred.";
  const status = err.status;
  const code = err.code || (status ? `HTTP_${status}` : "ERR");
  const msg = redactSecretsInText(err.message || "Request failed");
  if (status === 401 || code === "UNAUTHORIZED") {
    return "UNAUTHORIZED (401): Your session has expired. Please sign in again.";
  }
  if (status === 403 || code === "FORBIDDEN") {
    return `FORBIDDEN (403): ${msg}`;
  }
  if (status === 404 || code === "NOT_FOUND") {
    return "NOT_FOUND (404): I couldn't find an accessible record matching your request.";
  }
  if (status === 409 || code === "CONFLICT") {
    return `CONFLICT (409): ${msg} (Resolve any pending approval or refresh the record before retrying.)`;
  }
  if (status === 422 || status === 400) {
    return `${code} (${status}): ${msg}`;
  }
  if (status === 429 || code === "RATE_LIMITED") {
    return "RATE_LIMITED (429): Too many requests. Please wait a moment and try again.";
  }
  if (status === 504 || code === "TASK_TIMEOUT" || code === "UNKNOWN_EXECUTION_STATE") {
    return `${code} (${status || 504}): The operation timed out before confirmation. Please verify status before retrying.`;
  }
  if (status >= 500) {
    return `SERVICE_UNAVAILABLE (${status}): The service is temporarily unavailable. Please try again shortly.`;
  }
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
  const list = Array.isArray(customers)
    ? customers
    : Array.isArray(customers?.items)
      ? customers.items
      : [];
  for (const c of list) {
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

export function hasOrgSettingsWritePermission(user) {
  const perms = Array.isArray(user?.permissions) ? user.permissions : [];
  return perms.includes("*") || perms.includes("org.settings:write");
}

export function parseCsvList(value) {
  if (Array.isArray(value)) {
    return value.map((item) => String(item || "").trim()).filter(Boolean);
  }
  const seen = new Set();
  const out = [];
  for (const part of String(value || "").split(",")) {
    const trimmed = part.trim();
    if (trimmed && !seen.has(trimmed.toLowerCase())) {
      seen.add(trimmed.toLowerCase());
      out.push(trimmed);
    }
  }
  return out;
}

export function formatCsvList(items) {
  if (!Array.isArray(items)) return "";
  return items.map((item) => String(item || "").trim()).filter(Boolean).join(", ");
}

export function buildOrgDomainConfigUpdateBody(form) {
  const businessDomain = String(form?.business_domain || "").trim();
  const orgDesc = String(form?.organization_description || "").trim();
  const customerRefusal = String(form?.customer_refusal_message || "").trim();
  const staffRefusal = String(form?.staff_refusal_message || "").trim();
  return {
    business_domain: businessDomain || "customer_support",
    organization_description: orgDesc,
    supported_products: parseCsvList(form?.supported_products_text ?? form?.supported_products ?? ""),
    supported_services: parseCsvList(form?.supported_services_text ?? form?.supported_services ?? ""),
    allowed_support_topics: parseCsvList(
      form?.allowed_support_topics_text ?? form?.allowed_support_topics ?? ""
    ),
    supported_integrations: parseCsvList(
      form?.supported_integrations_text ?? form?.supported_integrations ?? ""
    ),
    customer_refusal_message: customerRefusal || null,
    staff_refusal_message: staffRefusal || null,
  };
}

export const EMPTY_PAGE_STATE = {
  items: [],
  totalCount: null,
  pageSize: 10,
  rangeStart: 0,
  rangeEnd: 0,
  hasNext: false,
  hasPrevious: false,
  nextCursor: null,
  previousCursor: null,
};

export function toPaginatedState(payload, prevState = EMPTY_PAGE_STATE, direction = null, fallbackSize = 10) {
  const isArray = Array.isArray(payload);
  const items = isArray
    ? payload
    : Array.isArray(payload?.items)
      ? payload.items
      : [];
  const count = items.length;
  const pageSize = Number(payload?.page_size || fallbackSize || prevState?.pageSize || 10);

  if (isArray) {
    let offset = 0;
    if (direction === "next" && prevState?.rangeEnd > 0) {
      offset = prevState.rangeEnd;
    } else if (direction === "prev" && prevState?.rangeStart > 1) {
      offset = Math.max(0, prevState.rangeStart - 1 - pageSize);
    }
    const rangeStart = count > 0 ? offset + 1 : 0;
    const rangeEnd = count > 0 ? offset + count : 0;
    const hasPrevious = offset > 0;
    const hasNext = count >= pageSize;
    return {
      items,
      totalCount: hasNext ? null : offset + count,
      pageSize,
      rangeStart,
      rangeEnd,
      hasNext,
      hasPrevious,
      nextCursor: hasNext ? `offset:${offset + count}` : null,
      previousCursor: hasPrevious ? `offset:${Math.max(0, offset - pageSize)}` : null,
    };
  }

  let rangeStart = count > 0 ? 1 : 0;
  let rangeEnd = count;
  if (direction === "next" && count > 0 && prevState?.rangeEnd > 0) {
    rangeStart = prevState.rangeEnd + 1;
    rangeEnd = rangeStart + count - 1;
  } else if (direction === "prev" && count > 0 && prevState?.rangeStart > 1) {
    rangeEnd = Math.max(count, prevState.rangeStart - 1);
    rangeStart = Math.max(1, rangeEnd - count + 1);
  }
  return {
    items,
    totalCount:
      typeof payload?.total_count === "number"
        ? payload.total_count
        : payload?.total_count === null
          ? null
          : count,
    pageSize,
    rangeStart,
    rangeEnd,
    hasNext: Boolean(payload?.has_next),
    hasPrevious: Boolean(payload?.has_previous),
    nextCursor: payload?.next_cursor || null,
    previousCursor: payload?.previous_cursor || null,
  };
}
