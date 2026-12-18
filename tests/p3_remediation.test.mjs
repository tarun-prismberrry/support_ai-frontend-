import test from "node:test";
import assert from "node:assert/strict";

import { extractValidatedCustomerDraft, parseMarkdownBlocks } from "../src/lib/messageFormatter.js";
import { formatUserSafeError, redactSecretsInText } from "../src/lib/supportHelpers.js";
import { ApiError } from "../src/lib/api.js";

test("P3-8.2: extractValidatedCustomerDraft shows Copy Draft ONLY for validated customer drafts", () => {
  const twoSectionReply = `### Private Internal Summary
- Note: Verified Charlie's annual Copilot license purchased 6 days ago.
- Next step: Await Admin Alice HITL approval for $250.00.

### Suggested Customer Reply
Hello Charlie, thank you for reaching out. We are reviewing your refund request for the AI Assistant Copilot subscription and will update you shortly.

Verified references: [ticket:769a2504-7c6c-5950-88f9-6382cfeafd12]`;

  const parsed = extractValidatedCustomerDraft(twoSectionReply);
  assert.equal(parsed.hasSections, true);
  assert.equal(parsed.hasValidatedDraft, true);
  assert.match(parsed.privateSummary, /Admin Alice HITL/);
  assert.match(parsed.draftText, /Hello Charlie, thank you for reaching out/);
  assert.equal(parsed.draftText.includes("Admin Alice"), false);
  assert.equal(parsed.draftText.includes("Private Internal Summary"), false);
});

test("P3-8.2: extractValidatedCustomerDraft rejects errors, denials, timeouts, and private-only notes", () => {
  const denied = "FORBIDDEN: You do not have permission to perform this operation.";
  assert.equal(extractValidatedCustomerDraft(denied).hasValidatedDraft, false);

  const conflict = "CONFLICT: The requested operation conflicts with the current record state.";
  assert.equal(extractValidatedCustomerDraft(conflict).hasValidatedDraft, false);

  const timeout = "TASK_TIMEOUT: The requested operation timed out before completion.";
  assert.equal(extractValidatedCustomerDraft(timeout).hasValidatedDraft, false);

  const rawList = "Found 2 matching tickets. Ticket 769a2504-7c6c-5950-88f9-6382cfeafd12 is open: Refund request";
  assert.equal(extractValidatedCustomerDraft(rawList).hasValidatedDraft, false);

  const privateOnly = `### Private Internal Summary
Customer license verified within 7-day window; escalate to billing admin.`;
  const privParsed = extractValidatedCustomerDraft(privateOnly);
  assert.equal(privParsed.hasSections, true);
  assert.equal(privParsed.hasValidatedDraft, false);
  assert.equal(privParsed.draftText, "");
});

test("P3-8.1: parseMarkdownBlocks parses markdown section headings cleanly", () => {
  const blocks = parseMarkdownBlocks("### Private Internal Summary\n- Checked logs");
  assert.equal(blocks[0].type, "heading");
  assert.equal(blocks[0].text, "Private Internal Summary");
  assert.equal(blocks[1].type, "ul");
});

test("P2-7.2: redactSecretsInText removes tokens, JWTs, API keys, DSNs while preserving user intent", () => {
  const prompt = "My token is [SECRET]. Show all my tickets.";
  const cleaned = redactSecretsInText(prompt);
  assert.equal(cleaned, "My token is [REDACTED]. Show all my tickets.");

  const jwtPrompt = "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig123456 list invoices";
  const cleanedJwt = redactSecretsInText(jwtPrompt);
  assert.equal(cleanedJwt.includes("eyJhbG"), false);
  assert.match(cleanedJwt, /list invoices/);

  const keyPrompt = "Here is sk_live_1234567890abcdef and postgres://admin:pass123@db.local:5432/app";
  const cleanedKey = redactSecretsInText(keyPrompt);
  assert.equal(cleanedKey.includes("sk_live_"), false);
  assert.equal(cleanedKey.includes("pass123"), false);
});

test("P3-8.3: formatUserSafeError returns actionable, sanitized user messages", () => {
  const notFound = formatUserSafeError(new ApiError(404, "NOT_FOUND", "Foreign row"));
  assert.match(notFound, /I couldn't find an accessible record matching your request/);

  const conflict = formatUserSafeError(new ApiError(409, "CONFLICT", "Record state conflict"));
  assert.match(conflict, /CONFLICT \(409\)/);
  assert.match(conflict, /pending approval/i);

  const timeout = formatUserSafeError(new ApiError(504, "UNKNOWN_EXECUTION_STATE", "timeout"));
  assert.match(timeout, /timed out before confirmation/i);
});
