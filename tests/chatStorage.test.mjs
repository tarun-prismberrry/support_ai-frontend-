import assert from "node:assert/strict";
import test from "node:test";
import {
  buildChatScopeKey,
  deriveThreadTitle,
  loadScopedConversation,
  mapServerMessagesToUi,
  reconcileServerConversations,
  sanitizeMessagesForStorage,
  saveScopedConversation,
  selectScopedThread,
  startNewScopedThread,
} from "../src/lib/chatStorage.js";

function createMemoryStorage() {
  const data = new Map();
  return {
    getItem(k) {
      return data.has(k) ? data.get(k) : null;
    },
    setItem(k, v) {
      data.set(k, String(v));
    },
  };
}

test("buildChatScopeKey isolates conversations by org, user, mode, and ticket", () => {
  assert.equal(
    buildChatScopeKey({ orgId: "org-1", userId: "u-1", mode: "customer", boundTicketId: "" }),
    "org-1:u-1:customer:__general__"
  );
  assert.equal(
    buildChatScopeKey({ orgId: "org-1", userId: "u-2", mode: "copilot", boundTicketId: "tk-9" }),
    "org-1:u-2:copilot:tk-9"
  );
});

test("saveScopedConversation persists threads across reloads, switches threads, and starts fresh chats", () => {
  const storage = createMemoryStorage();
  const scope = buildChatScopeKey({ orgId: "org-a", userId: "charlie", mode: "customer" });

  // Draft turn gets promoted to real threadId without keeping duplicate draft entry
  saveScopedConversation(storage, scope, {
    threadId: "",
    messages: [{ role: "user", content: "I was double charged on my invoice", streaming: true }],
    activeJob: null,
    lastSeq: 0,
  });
  saveScopedConversation(storage, scope, {
    threadId: "thr-1111",
    messages: [
      { role: "user", content: "I was double charged on my invoice" },
      { role: "assistant", content: "Which invoice ID was affected?", streaming: false },
    ],
    activeJob: { job_id: "job-1", thread_id: "thr-1111", stream_url: "/api/v1/chat/job-1/stream" },
    lastSeq: 4,
  });

  const restored = loadScopedConversation(storage, scope);
  assert.equal(restored.threads.length, 1);
  assert.equal(restored.activeThread.threadId, "thr-1111");
  assert.equal(restored.activeThread.messages.length, 2);
  assert.equal(restored.activeThread.messages[0].streaming, false);
  assert.equal(deriveThreadTitle(restored.activeThread.messages), "I was double charged on my invoice");

  // Start new chat while preserving thr-1111 in saved threads list
  startNewScopedThread(storage, scope);
  saveScopedConversation(storage, scope, {
    threadId: "thr-2222",
    messages: [
      { role: "user", content: "Show all my tickets" },
      { role: "assistant", content: "Found 10 matching tickets." },
    ],
  });

  const twoThreads = loadScopedConversation(storage, scope);
  assert.equal(twoThreads.threads.length, 2);
  assert.equal(twoThreads.activeThread.threadId, "thr-2222");

  const switchedBack = selectScopedThread(storage, scope, "thr-1111");
  assert.equal(switchedBack.activeThread.threadId, "thr-1111");
  assert.equal(sanitizeMessagesForStorage([{ role: "user", content: "  " }]).length, 0);
});

test("reconcileServerConversations treats RDS list as authoritative, restores active selection across remounts, and deduplicates messages", () => {
  const storage = createMemoryStorage();
  const scope = buildChatScopeKey({ orgId: "org-a", userId: "charlie", mode: "customer" });

  // Stale localStorage conversation that does not exist on server must be evicted
  saveScopedConversation(storage, scope, {
    threadId: "stale-local-only",
    messages: [{ role: "user", content: "Old stale message" }],
  });

  const serverItems = [
    {
      conversation_id: "thr-srv-2",
      thread_id: "thr-srv-2",
      mode: "customer",
      title: "Second conversation",
      message_count: 2,
      last_message: "Sure thing.",
      last_message_role: "ai",
      created_at: "2026-12-15T09:00:00Z",
      updated_at: "2026-12-15T10:00:00Z",
    },
    {
      conversation_id: "thr-srv-1",
      thread_id: "thr-srv-1",
      mode: "customer",
      title: "First conversation",
      message_count: 2,
      last_message: "Refund processed.",
      last_message_role: "ai",
      created_at: "2026-12-15T08:00:00Z",
      updated_at: "2026-12-15T09:00:00Z",
    },
  ];

  // Fresh browser (stale selection absent on server) -> auto-selects latest server thread & drops stale cache
  const initial = reconcileServerConversations(storage, scope, serverItems, {
    preserveExplicitNew: true,
  });
  assert.equal(initial.threads.length, 2);
  assert.equal(initial.threads.some((t) => t.threadId === "stale-local-only"), false);
  assert.equal(initial.selectedKey, "thr-srv-2");

  // Select thr-srv-1, unmount (My Tickets), then remount -> thr-srv-1 stays restored
  selectScopedThread(storage, scope, "thr-srv-1");
  const remounted = reconcileServerConversations(storage, scope, serverItems, {
    preserveExplicitNew: true,
  });
  assert.equal(remounted.selectedKey, "thr-srv-1");
  assert.equal(remounted.selectedThread.title, "First conversation");

  // Start explicit New Chat -> stays blank across remount until prompt sent or thread chosen
  startNewScopedThread(storage, scope);
  const stayedNew = reconcileServerConversations(storage, scope, serverItems, {
    preserveExplicitNew: true,
  });
  assert.equal(stayedNew.selectedKey, null);
  assert.equal(stayedNew.selectedThread, null);

  // Server message mapper enforces ascending message_order and deduplicates by message_id
  const mapped = mapServerMessagesToUi([
    { message_id: "m2", role: "ai", content: "Second", message_order: 2, created_at: "2026-12-15T09:01:00Z" },
    { message_id: "m1", role: "human", content: "First", message_order: 1, created_at: "2026-12-15T09:00:00Z" },
    { message_id: "m2", role: "ai", content: "Duplicate", message_order: 2, created_at: "2026-12-15T09:01:00Z" },
  ]);
  assert.deepEqual(
    mapped.map((m) => [m.id, m.role, m.content]),
    [
      ["m1", "user", "First"],
      ["m2", "assistant", "Second"],
    ]
  );
});
