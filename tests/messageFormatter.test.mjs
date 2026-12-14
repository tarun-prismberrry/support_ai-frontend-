import assert from "node:assert/strict";
import test from "node:test";
import {
  formatStatusLabel,
  getStatusTone,
  parseAssistantMessage,
  parseInlineSegments,
  parseMarkdownBlocks,
} from "../src/lib/messageFormatter.js";

test("parseAssistantMessage extracts structured tickets and deduplicated verified references", () => {
  const sample =
    "Found 10 matching tickets. Ticket 769a2504-7c6c-5950-88f9-6382cfeafd12 is closed: Refund request for AI Assistant Copilot annual subscription; Ticket 6e395c47-530f-5c39-a279-ff2d4dfc6dab is in_progress: Issue with Enterprise Cloud Suite: billing error #1765; Ticket d28090f6-7ddd-52e9-b8dd-a49f41e4b8f8 is closed: Issue with Database Cluster: security error #1459 Verified references: [ticket:769a2504-7c6c-5950-88f9-6382cfeafd12], [ticket:6e395c47-530f-5c39-a279-ff2d4dfc6dab], [ticket:d28090f6-7ddd-52e9-b8dd-a49f41e4b8f8], [ticket:769a2504-7c6c-5950-88f9-6382cfeafd12]";

  const parsed = parseAssistantMessage(sample);
  assert.equal(parsed.intro, "Found 10 matching tickets.");
  assert.equal(parsed.tickets.length, 3);
  assert.deepEqual(parsed.tickets[0], {
    id: "769a2504-7c6c-5950-88f9-6382cfeafd12",
    shortId: "769a2504",
    status: "closed",
    title: "Refund request for AI Assistant Copilot annual subscription",
  });
  assert.equal(parsed.tickets[1].status, "in_progress");
  assert.equal(parsed.tickets[1].title, "Issue with Enterprise Cloud Suite: billing error #1765");
  assert.equal(parsed.references.length, 3);
  assert.equal(parsed.references[0].kind, "ticket");
  assert.equal(parsed.references[0].shortId, "769a2504");
  assert.equal(parsed.plainText.includes("Verified references"), false);
});

test("parseMarkdownBlocks and parseInlineSegments parse lists, code, and bold spans", () => {
  const md = "Policy **summary**:\n- Full refund within `14 days`\n- Pro-rated after\n\n1. Submit invoice\n2. Wait for review";
  const blocks = parseMarkdownBlocks(md);
  assert.deepEqual(blocks.map((b) => b.type), ["p", "ul", "ol"]);
  assert.deepEqual(blocks[1].items, ["Full refund within `14 days`", "Pro-rated after"]);

  const segs = parseInlineSegments("Check **status** via `GET /tickets` now.");
  assert.deepEqual(segs, [
    { type: "text", text: "Check " },
    { type: "bold", text: "status" },
    { type: "text", text: " via " },
    { type: "code", text: "GET /tickets" },
    { type: "text", text: " now." },
  ]);
});

test("parseAssistantMessage handles empty strings and status tone helpers", () => {
  assert.deepEqual(parseAssistantMessage(""), {
    intro: "",
    tickets: [],
    blocks: [],
    references: [],
    plainText: "",
  });
  assert.equal(getStatusTone("in_progress"), "blue");
  assert.equal(getStatusTone("resolved"), "green");
  assert.equal(getStatusTone("open"), "amber");
  assert.equal(getStatusTone("urgent"), "red");
  assert.equal(getStatusTone("refunded"), "purple");
  assert.equal(getStatusTone("closed"), "slate");
  assert.equal(formatStatusLabel("partially_refunded"), "partially refunded");
});
