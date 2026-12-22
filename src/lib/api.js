const BASE_URL = (process.env.NEXT_PUBLIC_API_BASE_URL || "").replace(/\/$/, "");

export const ORG_BRANDS = {
  "11111111-1111-1111-1111-111111111111": {
    name: "ਮਿੱਤਰਾਂ ਦਾ Agent",
    tagline: "Enterprise Cloud Suite & API Gateway Support",
    accent: "#2563eb",
    badge: "ORG A",
  },
  "22222222-2222-2222-2222-222222222222": {
    name: "Apex Data Corp",
    tagline: "Analytics Platform Customer Support",
    accent: "#7c3aed",
    badge: "ORG B",
  },
};

export function getBrandForOrg(orgId) {
  return (
    ORG_BRANDS[orgId] || {
      name: "ਮਿੱਤਰਾਂ ਦਾ Agent",
      tagline: "Multi-Tenant B2B Support Platform",
      accent: "#2563eb",
      badge: "TENANT",
    }
  );
}

export const TEST_PERSONAS = [
  {
    label: "Charlie",
    sub: "Customer · ਮਿੱਤਰਾਂ ਦਾ Agent",
    email: "charlie@customer.com",
    password: "Password123!",
    kind: "customer",
  },
  {
    label: "Bob",
    sub: "Support Agent · ਮਿੱਤਰਾਂ ਦਾ Agent",
    email: "bob@orga.com",
    password: "Password123!",
    kind: "staff",
  },
  {
    label: "Alice",
    sub: "Org Admin · ਮਿੱਤਰਾਂ ਦਾ Agent",
    email: "alice@orga.com",
    password: "Password123!",
    kind: "admin",
  },
  {
    label: "Eve",
    sub: "Customer · Apex Corp",
    email: "eve@customer-b.com",
    password: "Password123!",
    kind: "customer",
  },
  {
    label: "Dave",
    sub: "Org Admin · Apex Corp",
    email: "dave@orgb.com",
    password: "Password123!",
    kind: "admin",
  },
];

export class ApiError extends Error {
  constructor(status, code, message, details = null) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

let unauthorizedHandler = null;

export function setUnauthorizedHandler(handler) {
  unauthorizedHandler = typeof handler === "function" ? handler : null;
}

export async function apiRequest(
  path,
  { method = "GET", token = "", body = null, onTrace = null } = {}
) {
  const isFormData = typeof FormData !== "undefined" && body instanceof FormData;
  const headers = {};
  if (!isFormData) {
    headers["Content-Type"] = "application/json";
  }
  if (token) headers.Authorization = `Bearer ${token}`;

  const startedAt = performance.now();
  const resp = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: body !== null ? (isFormData ? body : JSON.stringify(body)) : undefined,
  });

  const elapsedMs = Math.round(performance.now() - startedAt);
  const text = await resp.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }

  if (onTrace) {
    onTrace({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      ts: new Date().toLocaleTimeString(),
      method,
      path,
      status: resp.status,
      elapsedMs,
      code: resp.ok ? "OK" : json?.error?.code || `HTTP_${resp.status}`,
      requestBody: isFormData ? "[FormData]" : body,
      responsePreview: json,
    });
  }

  if (!resp.ok) {
    if (resp.status === 401 && unauthorizedHandler && token) {
      unauthorizedHandler();
    }
    const err = json?.error;
    throw new ApiError(
      resp.status,
      err?.code || `HTTP_${resp.status}`,
      err?.message || json?.detail || text || `Request failed (${resp.status})`,
      err?.details || null
    );
  }
  return json;
}

export async function streamChatJob({
  streamUrl,
  token,
  lastSeq = 0,
  signal,
  onEvent,
  onTrace = null,
}) {
  const headers = { Accept: "text/event-stream" };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (lastSeq > 0) headers["Last-Event-ID"] = String(lastSeq);

  const startedAt = performance.now();
  const resp = await fetch(`${BASE_URL}${streamUrl}`, {
    method: "GET",
    headers,
    signal,
  });

  if (onTrace) {
    onTrace({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      ts: new Date().toLocaleTimeString(),
      method: "SSE",
      path: lastSeq > 0 ? `${streamUrl} (Last-Event-ID: ${lastSeq})` : streamUrl,
      status: resp.status,
      elapsedMs: Math.round(performance.now() - startedAt),
      code: resp.ok ? "STREAM_OPEN" : `HTTP_${resp.status}`,
      requestBody: null,
      responsePreview: null,
    });
  }

  if (!resp.ok) {
    if (resp.status === 401 && unauthorizedHandler && token) {
      unauthorizedHandler();
    }
    const text = await resp.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    throw new ApiError(
      resp.status,
      json?.error?.code || `HTTP_${resp.status}`,
      json?.error?.message || text || `SSE failed (${resp.status})`
    );
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const frames = buffer.split("\n\n");
    buffer = frames.pop() || "";

    for (const frame of frames) {
      if (!frame.trim() || frame.startsWith(":")) continue;

      let id = null;
      let event = "message";
      const dataLines = [];

      for (const line of frame.split("\n")) {
        if (line.startsWith("id:")) id = Number(line.slice(3).trim());
        else if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
      }

      const rawData = dataLines.join("\n");
      let data = rawData;
      try {
        data = rawData ? JSON.parse(rawData) : null;
      } catch {
        // Keep raw text if not JSON
      }

      onEvent({ id, event, data });
    }
  }
}

export async function fetchChatConversations({
  token,
  mode = "",
  ticketId = "",
  limit = 25,
  offset = 0,
  onTrace = null,
} = {}) {
  const params = new URLSearchParams();
  if (mode) params.set("mode", mode);
  if (ticketId) params.set("ticket_id", String(ticketId));
  params.set("limit", String(limit));
  params.set("offset", String(offset));
  return apiRequest(`/api/v1/chat/conversations?${params.toString()}`, {
    method: "GET",
    token,
    onTrace,
  });
}

export async function fetchConversationMessages({
  token,
  conversationId,
  mode = "",
  ticketId = "",
  limit = 100,
  offset = 0,
  onTrace = null,
} = {}) {
  const params = new URLSearchParams();
  if (mode) params.set("mode", mode);
  if (ticketId) params.set("ticket_id", String(ticketId));
  params.set("limit", String(limit));
  params.set("offset", String(offset));
  const safeId = encodeURIComponent(String(conversationId || "").trim());
  return apiRequest(`/api/v1/chat/conversations/${safeId}/messages?${params.toString()}`, {
    method: "GET",
    token,
    onTrace,
  });
}

export function buildPaginationQuery(options = {}) {
  const normalized = { ...options };
  if (normalized.page_size && !normalized.limit) {
    normalized.limit = normalized.page_size;
  }
  if (normalized.offset === undefined && typeof normalized.cursor === "string") {
    const m = normalized.cursor.match(/^(?:offset|next|prev):(\d+)$/);
    if (m) normalized.offset = Number(m[1]);
  }
  const params = new URLSearchParams();
  for (const [key, rawValue] of Object.entries(normalized)) {
    if (rawValue === undefined || rawValue === null || rawValue === "") continue;
    if (typeof rawValue === "boolean") {
      if (rawValue) params.set(key, "true");
      continue;
    }
    params.set(key, String(rawValue));
  }
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

export async function fetchTicketsPage({ token, onTrace = null, ...filters } = {}) {
  const qs = buildPaginationQuery(filters);
  return apiRequest(`/api/v1/tickets${qs}`, { method: "GET", token, onTrace });
}

export async function fetchTicketCount({ token, onTrace = null, ...filters } = {}) {
  const qs = buildPaginationQuery(filters);
  return apiRequest(`/api/v1/tickets/count${qs}`, { method: "GET", token, onTrace });
}

export async function downloadTicketExport({
  token,
  format = "csv",
  onTrace = null,
  ...filters
} = {}) {
  const qs = buildPaginationQuery({ ...filters, format });
  const path = `/api/v1/tickets/export${qs}`;
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  const startedAt = performance.now();
  const resp = await fetch(`${BASE_URL}${path}`, { method: "GET", headers });
  const elapsedMs = Math.round(performance.now() - startedAt);
  if (onTrace) {
    onTrace({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      ts: new Date().toLocaleTimeString(),
      method: "GET",
      path,
      status: resp.status,
      elapsedMs,
      code: resp.ok ? "OK" : `HTTP_${resp.status}`,
      requestBody: null,
      responsePreview: null,
    });
  }
  if (!resp.ok) {
    const text = await resp.text();
    throw new ApiError(resp.status, `HTTP_${resp.status}`, text || "Ticket export failed");
  }
  const blob = await resp.blob();
  const ext = format === "json" ? "json" : "csv";
  if (typeof window !== "undefined") {
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `tickets-export.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.URL.revokeObjectURL(url);
  }
  return { ok: true, format: ext, size: blob.size };
}
