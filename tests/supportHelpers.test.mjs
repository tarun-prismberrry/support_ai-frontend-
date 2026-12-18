import assert from "node:assert/strict";
import test from "node:test";
import { ApiError, apiRequest, setUnauthorizedHandler } from "../src/lib/api.js";
import {
  buildApproveRefundBody,
  buildChatRequestBody,
  buildCustomerMap,
  buildOrgDomainConfigUpdateBody,
  buildRejectRefundBody,
  buildTraceCurl,
  formatCsvList,
  formatShortId,
  formatTimestamp,
  formatUserSafeError,
  getAllowedTicketTransitions,
  hasOrgSettingsWritePermission,
  parseCsvList,
  parseHitlRequiredEvent,
  resolveCustomerInfo,
} from "../src/lib/supportHelpers.js";

test("buildChatRequestBody sends explicit customer and copilot modes with thread/ticket IDs", () => {
  assert.deepEqual(
    buildChatRequestBody({
      message: "List my tickets",
      mode: "customer",
      threadId: "",
      boundTicketId: "",
    }),
    {
      message: "List my tickets",
      mode: "customer",
      thread_id: null,
      ticket_id: null,
    }
  );

  assert.deepEqual(
    buildChatRequestBody({
      message: "Summarize ticket",
      mode: "copilot",
      threadId: "t-1",
      boundTicketId: "tk-1",
    }),
    {
      message: "Summarize ticket",
      mode: "copilot",
      thread_id: "t-1",
      ticket_id: "tk-1",
    }
  );
});

test("parseHitlRequiredEvent captures correlation fields and rejects malformed payloads", () => {
  const bad = parseHitlRequiredEvent({ amount: "120.00" });
  assert.equal(bad.valid, false);

  const ok = parseHitlRequiredEvent(
    {
      invoice_id: "inv-1",
      amount: "120.00",
      execution_id: "exec-1",
      reason: "duplicate charge",
      idempotency_key: "idem-12345678",
    },
    { job_id: "job-1", thread_id: "thr-1", mode: "copilot" },
    "tck-1"
  );
  assert.equal(ok.valid, true);
  assert.equal(ok.pending.job_id, "job-1");
  assert.equal(ok.pending.execution_id, "exec-1");
  assert.equal(ok.pending.thread_id, "thr-1");
  assert.equal(ok.pending.mode, "copilot");
  assert.equal(ok.pending.ticket_id, "tck-1");
  assert.equal(ok.pending.status, "pending");
});

test("buildApproveRefundBody and buildRejectRefundBody include full Backend correlation fields", () => {
  const pending = {
    invoice_id: "inv-1",
    amount: "120.00",
    job_id: "job-1",
    execution_id: "exec-1",
    thread_id: "thr-1",
    mode: "copilot",
    reason: "duplicate charge",
    idempotency_key: "idem-12345678",
  };
  assert.deepEqual(buildApproveRefundBody(pending), {
    amount: "120.00",
    job_id: "job-1",
    execution_id: "exec-1",
    thread_id: "thr-1",
    mode: "copilot",
    reason: "duplicate charge",
    idempotency_key: "idem-12345678",
  });
  assert.deepEqual(buildRejectRefundBody(pending, "Not eligible"), {
    amount: "120.00",
    reason: "Not eligible",
    job_id: "job-1",
    execution_id: "exec-1",
    thread_id: "thr-1",
    mode: "copilot",
  });
});

test("getAllowedTicketTransitions enforces Backend state machine", () => {
  assert.deepEqual(getAllowedTicketTransitions("open", true), ["in_progress", "resolved", "closed"]);
  assert.deepEqual(getAllowedTicketTransitions("resolved", true), ["closed", "in_progress"]);
  assert.deepEqual(getAllowedTicketTransitions("closed", true), ["in_progress"]);
  assert.deepEqual(getAllowedTicketTransitions("resolved", false), ["closed"]);
  assert.deepEqual(getAllowedTicketTransitions("open", false), []);
});

test("formatUserSafeError maps HTTP statuses and redacts JWTs", () => {
  assert.match(formatUserSafeError(new ApiError(401, "UNAUTHORIZED", "bad")), /401/);
  assert.match(formatUserSafeError(new ApiError(403, "FORBIDDEN", "denied")), /FORBIDDEN \(403\)/);
  assert.match(formatUserSafeError(new ApiError(409, "CONFLICT", "dup")), /CONFLICT \(409\)/);
  assert.match(formatUserSafeError(new ApiError(429, "RATE_LIMITED", "slow")), /429/);
  assert.match(formatUserSafeError(new ApiError(503, "UNAVAILABLE", "down")), /503/);
  const redacted = formatUserSafeError(
    new ApiError(400, "BAD", "token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig leaked")
  );
  assert.equal(redacted.includes("eyJ"), false);
});

test("apiRequest triggers unauthorized handler on 401 but NOT on 403", async () => {
  const origFetch = globalThis.fetch;
  let unauthCount = 0;
  setUnauthorizedHandler(() => {
    unauthCount += 1;
  });

  try {
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ error: { code: "FORBIDDEN", message: "No perm" } }), {
        status: 403,
        headers: { "Content-Type": "application/json" },
      });
    await assert.rejects(() => apiRequest("/api/v1/test", { token: "tok" }), { status: 403 });
    assert.equal(unauthCount, 0);

    globalThis.fetch = async () =>
      new Response(JSON.stringify({ error: { code: "UNAUTHORIZED", message: "Expired" } }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    await assert.rejects(() => apiRequest("/api/v1/test", { token: "tok" }), { status: 401 });
    assert.equal(unauthCount, 1);
  } finally {
    globalThis.fetch = origFetch;
    setUnauthorizedHandler(null);
  }
});

test("customer lookup helpers and ID/timestamp/curl formatting work reliably", () => {
  assert.equal(formatShortId("4a9c2f10-1111-2222-3333-444444444444"), "4a9c2f10");
  assert.equal(formatShortId(""), "-");
  assert.equal(formatTimestamp(null), "-");
  assert.equal(formatTimestamp("2026-12-17T08:15:30Z"), "2026-12-17 08:15:30 UTC");

  const map = buildCustomerMap([
    { id: "cust-1", full_name: "Charlie Customer", email: "charlie@example.com", phone: "555-0100" },
  ]);
  assert.deepEqual(
    resolveCustomerInfo({ customer_id: "cust-1" }, map),
    {
      id: "cust-1",
      name: "Charlie Customer",
      email: "charlie@example.com",
      phone: "555-0100",
      resolved: true,
    }
  );
  assert.equal(
    resolveCustomerInfo({ customer_id: "cccccccc-2222-3333-4444-555555555555" }, map).name,
    "Customer cccccccc"
  );

  const curl = buildTraceCurl(
    {
      method: "POST",
      path: "/api/v1/tickets/123/messages",
      requestBody: { body: "Hello 'world'" },
    },
    "http://localhost:8000"
  );
  assert.match(curl, /curl -i -X POST "http:\/\/localhost:8000\/api\/v1\/tickets\/123\/messages"/);
  assert.match(curl, /Authorization: Bearer <YOUR_JWT>/);
  assert.match(curl, /-d '/);
});

test("OrgDomainConfig helpers parse CSV lists, check org.settings:write, and normalize update body", () => {
  assert.equal(hasOrgSettingsWritePermission({ permissions: ["*"] }), true);
  assert.equal(hasOrgSettingsWritePermission({ permissions: ["org.settings:write"] }), true);
  assert.equal(hasOrgSettingsWritePermission({ permissions: ["ticket.read:org"] }), false);

  assert.deepEqual(parseCsvList("API Gateway Pro, API gateway pro, Database Cluster, "), [
    "API Gateway Pro",
    "Database Cluster",
  ]);
  assert.equal(formatCsvList(["REST API", "JWT SSO"]), "REST API, JWT SSO");

  assert.deepEqual(
    buildOrgDomainConfigUpdateBody({
      business_domain: "  b2b_saas_customer_support  ",
      organization_description: "  SaaS support & billing  ",
      supported_products_text: "Enterprise Cloud Suite, API Gateway Pro",
      supported_services_text: "Billing, Support",
      allowed_support_topics_text: "tickets, refunds",
      supported_integrations_text: "REST API, Webhooks",
      customer_refusal_message: "   ",
      staff_refusal_message: "Staff support tasks only.",
    }),
    {
      business_domain: "b2b_saas_customer_support",
      organization_description: "SaaS support & billing",
      supported_products: ["Enterprise Cloud Suite", "API Gateway Pro"],
      supported_services: ["Billing", "Support"],
      allowed_support_topics: ["tickets", "refunds"],
      supported_integrations: ["REST API", "Webhooks"],
      customer_refusal_message: null,
      staff_refusal_message: "Staff support tasks only.",
    }
  );
});
