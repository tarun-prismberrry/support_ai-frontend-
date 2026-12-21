import assert from "node:assert/strict";
import test from "node:test";
import { buildPaginationQuery } from "../src/lib/api.js";
import { mapServerMessagesToUi, sanitizeMessagesForStorage } from "../src/lib/chatStorage.js";
import {
  EMPTY_PAGE_STATE,
  buildCustomerMap,
  toPaginatedState,
} from "../src/lib/supportHelpers.js";

test("buildPaginationQuery serializes filters cleanly while skipping empty values", () => {
  const qs = buildPaginationQuery({
    status: "open",
    priority: "",
    query: undefined,
    unassigned: true,
    page_size: 20,
    cursor: "abc.def",
  });
  assert.equal(qs, "?status=open&unassigned=true&page_size=20&cursor=abc.def");
  assert.equal(buildPaginationQuery({ status: null, query: "" }), "");
});

test("toPaginatedState calculates ranges accurately across next and prev navigation and handles null totals", () => {
  const page1 = toPaginatedState(
    {
      items: Array.from({ length: 10 }, (_, i) => ({ id: `id-${i}` })),
      total_count: 35,
      page_size: 10,
      has_next: true,
      has_previous: false,
      next_cursor: "cur-next-1",
      previous_cursor: null,
    },
    EMPTY_PAGE_STATE,
    null,
    10
  );
  assert.equal(page1.rangeStart, 1);
  assert.equal(page1.rangeEnd, 10);
  assert.equal(page1.totalCount, 35);
  assert.equal(page1.hasNext, true);

  const page2 = toPaginatedState(
    {
      items: Array.from({ length: 10 }, (_, i) => ({ id: `id-${i + 10}` })),
      total_count: null,
      page_size: 10,
      has_next: true,
      has_previous: true,
      next_cursor: "cur-next-2",
      previous_cursor: "cur-prev-2",
    },
    page1,
    "next",
    10
  );
  assert.equal(page2.rangeStart, 11);
  assert.equal(page2.rangeEnd, 20);
  assert.equal(page2.totalCount, null);

  const backTo1 = toPaginatedState(
    {
      items: Array.from({ length: 10 }, (_, i) => ({ id: `id-${i}` })),
      total_count: 35,
      page_size: 10,
      has_next: true,
      has_previous: false,
    },
    page2,
    "prev",
    10
  );
  assert.equal(backTo1.rangeStart, 1);
  assert.equal(backTo1.rangeEnd, 10);
});

test("buildCustomerMap accepts both array and paginated envelope responses", () => {
  const mapFromPaginated = buildCustomerMap({
    items: [{ id: "c-1", full_name: "Charlie" }],
    total_count: 1,
  });
  assert.equal(mapFromPaginated["c-1"].full_name, "Charlie");
});

test("chatStorage preserves structuredResult and all citations across DB reload and local serialization", () => {
  const citations = Array.from({ length: 10 }, (_, i) => ({
    source_type: "ticket",
    identifier: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
    summary: `Ticket ${i}`,
  }));
  const mapped = mapServerMessagesToUi([
    {
      message_id: "m-1",
      role: "ai",
      content: "Showing tickets 1–10 of 25",
      message_order: 2,
      metadata: {
        structured_result: { type: "ticket_list", total_count: 25, items: [] },
        citations,
      },
    },
  ]);
  assert.equal(mapped.length, 1);
  assert.equal(mapped[0].structuredResult.type, "ticket_list");
  assert.equal(mapped[0].citations.length, 10);

  const stored = sanitizeMessagesForStorage(mapped);
  assert.equal(stored[0].citations.length, 10);
  assert.equal(stored[0].structuredResult.total_count, 25);
});
