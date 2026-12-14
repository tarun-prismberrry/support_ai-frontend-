export const CHAT_STORAGE_KEY = "support_ai_chat_threads_v1";
const MAX_THREADS_PER_SCOPE = 15;
const MAX_MESSAGES_PER_THREAD = 100;

export function buildChatScopeKey({
  orgId = "",
  userId = "",
  mode = "customer",
  boundTicketId = "",
} = {}) {
  const safeOrg = String(orgId || "anon").trim() || "anon";
  const safeUser = String(userId || "anon").trim() || "anon";
  const safeMode = mode === "copilot" ? "copilot" : "customer";
  const safeTicket = String(boundTicketId || "__general__").trim() || "__general__";
  return `${safeOrg}:${safeUser}:${safeMode}:${safeTicket}`;
}

export function sanitizeMessagesForStorage(messages) {
  if (!Array.isArray(messages)) return [];
  return messages
    .filter((m) => m && typeof m.content === "string" && m.content.trim().length > 0)
    .slice(-MAX_MESSAGES_PER_THREAD)
    .map((m) => ({
      role: m.role === "user" ? "user" : m.role === "system" ? "system" : "assistant",
      content: m.content,
      escalatedId: m.escalatedId || null,
      streaming: false,
    }));
}

export function deriveThreadTitle(messages, fallback = "Conversation") {
  if (!Array.isArray(messages)) return fallback;
  const firstUser = messages.find((m) => m?.role === "user" && typeof m.content === "string" && m.content.trim());
  if (!firstUser) return fallback;
  const normalized = firstUser.content.trim().replace(/\s+/g, " ");
  return normalized.length > 48 ? `${normalized.slice(0, 45)}...` : normalized;
}

function readStore(storage) {
  if (!storage || typeof storage.getItem !== "function") return {};
  try {
    const raw = storage.getItem(CHAT_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeStore(storage, data) {
  if (!storage || typeof storage.setItem !== "function") return;
  try {
    storage.setItem(CHAT_STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Ignore storage quota / private-mode restrictions
  }
}

function trimThreads(threadsMap) {
  const entries = Object.values(threadsMap || {})
    .filter((t) => t && typeof t === "object")
    .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0))
    .slice(0, MAX_THREADS_PER_SCOPE);
  return Object.fromEntries(entries.map((t) => [t.key, t]));
}

export function loadScopedConversation(storage, scopeKey) {
  const store = readStore(storage);
  const bucket = store[scopeKey];
  if (!bucket || typeof bucket !== "object") {
    return { activeThread: null, threads: [] };
  }
  const threadsMap = trimThreads(bucket.threads);
  const activeKey = bucket.activeKey && threadsMap[bucket.activeKey] ? bucket.activeKey : null;
  const threads = Object.values(threadsMap);
  const activeThread = activeKey ? threadsMap[activeKey] : threads[0] || null;
  return { activeThread, threads };
}

export function saveScopedConversation(storage, scopeKey, snapshot) {
  if (!storage || !scopeKey || !snapshot) return loadScopedConversation(storage, scopeKey);
  const sanitizedMessages = sanitizeMessagesForStorage(snapshot.messages);
  const threadId = String(snapshot.threadId || "").trim();
  const pendingHitl = snapshot.pendingHitl || null;

  if (sanitizedMessages.length === 0 && !threadId && !pendingHitl) {
    return loadScopedConversation(storage, scopeKey);
  }

  const store = readStore(storage);
  const bucket = store[scopeKey] && typeof store[scopeKey] === "object" ? store[scopeKey] : { activeKey: null, threads: {} };
  const threadsMap = { ...(bucket.threads || {}) };

  const key = threadId || "draft";
  if (threadId && threadsMap.draft) {
    delete threadsMap.draft;
  }

  threadsMap[key] = {
    key,
    threadId,
    title: deriveThreadTitle(sanitizedMessages, threadId ? `Chat ${threadId.slice(0, 8)}` : "New Chat"),
    messages: sanitizedMessages,
    activeJob: snapshot.activeJob || null,
    lastSeq: Number(snapshot.lastSeq || 0),
    pendingHitl,
    updatedAt: Date.now(),
  };

  store[scopeKey] = {
    activeKey: key,
    threads: trimThreads(threadsMap),
  };
  writeStore(storage, store);
  return loadScopedConversation(storage, scopeKey);
}

export function selectScopedThread(storage, scopeKey, targetKey) {
  const store = readStore(storage);
  const bucket = store[scopeKey];
  if (!bucket || typeof bucket !== "object" || !bucket.threads?.[targetKey]) {
    return loadScopedConversation(storage, scopeKey);
  }
  bucket.activeKey = targetKey;
  store[scopeKey] = bucket;
  writeStore(storage, store);
  return loadScopedConversation(storage, scopeKey);
}

export function startNewScopedThread(storage, scopeKey) {
  const store = readStore(storage);
  const bucket = store[scopeKey];
  if (bucket && typeof bucket === "object") {
    bucket.activeKey = null;
    if (bucket.threads?.draft) {
      delete bucket.threads.draft;
    }
    store[scopeKey] = bucket;
    writeStore(storage, store);
  }
  return loadScopedConversation(storage, scopeKey);
}
