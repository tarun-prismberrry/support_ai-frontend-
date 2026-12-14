import assert from "node:assert/strict";
import test from "node:test";
import {
  buildChatScopeKey,
  deriveThreadTitle,
  loadScopedConversation,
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
