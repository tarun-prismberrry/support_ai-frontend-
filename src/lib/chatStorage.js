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
      structuredResult: m.structuredResult || null,
      citations: Array.isArray(m.citations) ? m.citations : [],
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
    explicitNew: false,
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
  bucket.explicitNew = false;
  store[scopeKey] = bucket;
  writeStore(storage, store);
  return loadScopedConversation(storage, scopeKey);
}

export function startNewScopedThread(storage, scopeKey) {
  const store = readStore(storage);
  const bucket = store[scopeKey];
  if (bucket && typeof bucket === "object") {
    bucket.activeKey = null;
    bucket.explicitNew = true;
    if (bucket.threads?.draft) {
      delete bucket.threads.draft;
    }
    store[scopeKey] = bucket;
    writeStore(storage, store);
  } else if (scopeKey) {
    store[scopeKey] = { activeKey: null, explicitNew: true, threads: {} };
    writeStore(storage, store);
  }
  return loadScopedConversation(storage, scopeKey);
}

export function clearExplicitNewThreadFlag(storage, scopeKey) {
  const store = readStore(storage);
  const bucket = store[scopeKey];
  if (bucket && typeof bucket === "object" && bucket.explicitNew) {
    bucket.explicitNew = false;
    store[scopeKey] = bucket;
    writeStore(storage, store);
  }
}

const STRUCTURED_CACHE_PREFIX = "support_ai_structured_v1:";

export function saveStructuredResultForThread(threadId, content, structuredResult, citations = []) {
  if (typeof window === "undefined" || !threadId || !content || !structuredResult) return;
  try {
    const key = `${STRUCTURED_CACHE_PREFIX}${threadId}`;
    const raw = window.sessionStorage.getItem(key);
    const map = raw ? JSON.parse(raw) : {};
    map[content] = { structuredResult, citations: Array.isArray(citations) ? citations : [] };
    window.sessionStorage.setItem(key, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadStructuredResultsForThread(threadId) {
  if (typeof window === "undefined" || !threadId) return {};
  try {
    const raw = window.sessionStorage.getItem(`${STRUCTURED_CACHE_PREFIX}${threadId}`);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function mapServerMessagesToUi(serverMessages, threadId = null) {
  if (!Array.isArray(serverMessages)) return [];
  const cachedByContent = loadStructuredResultsForThread(threadId);
  const seenIds = new Set();
  return [...serverMessages]
    .filter((m) => m && typeof m.content === "string" && m.content.trim().length > 0)
    .sort((a, b) => Number(a.message_order || 0) - Number(b.message_order || 0))
    .filter((m) => {
      const id = m.message_id ? String(m.message_id) : "";
      if (!id) return true;
      if (seenIds.has(id)) return false;
      seenIds.add(id);
      return true;
    })
    .map((m) => {
      const cached = m.role !== "human" ? cachedByContent[m.content] : null;
      return {
        id: m.message_id || null,
        role: m.role === "human" ? "user" : m.role === "system" ? "system" : "assistant",
        content: m.content,
        messageOrder: Number(m.message_order || 0),
        createdAt: m.created_at || null,
        escalatedId: null,
        structuredResult: m.metadata?.structured_result || cached?.structuredResult || null,
        citations:
          Array.isArray(m.metadata?.citations) && m.metadata.citations.length > 0
            ? m.metadata.citations
            : cached?.citations || [],
        streaming: false,
      };
    });
}

export function mapServerConversationToThread(item, existingLocal = null) {
  const threadId = String(item?.thread_id || "").trim();
  const updatedMs = item?.updated_at ? Date.parse(item.updated_at) : NaN;
  return {
    key: threadId,
    threadId,
    conversationId: String(item?.conversation_id || threadId),
    mode: item?.mode === "copilot" ? "copilot" : "customer",
    title: String(item?.title || (threadId ? `Chat ${threadId.slice(0, 8)}` : "Conversation")),
    messageCount: Number(item?.message_count || 0),
    lastMessage: typeof item?.last_message === "string" ? item.last_message : "",
    activeJob: existingLocal?.activeJob || null,
    lastSeq: Number(existingLocal?.lastSeq || 0),
    pendingHitl: existingLocal?.pendingHitl || null,
    updatedAt: Number.isFinite(updatedMs) ? updatedMs : Date.now(),
    source: "server",
  };
}

export function reconcileServerConversations(storage, scopeKey, serverItems, options = {}) {
  const store = readStore(storage);
  const bucket =
    store[scopeKey] && typeof store[scopeKey] === "object"
      ? store[scopeKey]
      : { activeKey: null, explicitNew: false, threads: {} };

  const localThreads = bucket.threads && typeof bucket.threads === "object" ? bucket.threads : {};
  const rawList = Array.isArray(serverItems) ? serverItems : [];
  const list =
    options.expectedTicketId !== undefined
      ? rawList.filter((item) => {
          if (!item) return false;
          const itemTicketId = item.ticket_id ? String(item.ticket_id).trim() : null;
          if (options.expectedTicketId) {
            return itemTicketId === String(options.expectedTicketId).trim();
          }
          return itemTicketId === null;
        })
      : rawList;
  const serverThreads = list
    .filter((item) => item && item.thread_id)
    .map((item) =>
      mapServerConversationToThread(item, localThreads[String(item.thread_id).trim()] || null)
    );

  // Preserve ONLY an active in-progress local job that has not yet been written to RDS
  const serverThreadIds = new Set(serverThreads.map((t) => t.key));
  const reconciledMap = {};
  for (const t of serverThreads) {
    reconciledMap[t.key] = {
      ...(localThreads[t.key] || {}),
      ...t,
      messages: Array.isArray(localThreads[t.key]?.messages) ? localThreads[t.key].messages : [],
    };
  }
  const activeKeyCandidate =
    options.preferredKey !== undefined ? options.preferredKey : bucket.activeKey;
  if (
    activeKeyCandidate &&
    !serverThreadIds.has(activeKeyCandidate) &&
    localThreads[activeKeyCandidate]?.activeJob &&
    activeKeyCandidate !== "draft"
  ) {
    reconciledMap[activeKeyCandidate] = localThreads[activeKeyCandidate];
  }

  let selectedKey = null;
  if (options.preserveExplicitNew && bucket.explicitNew && options.preferredKey === undefined) {
    selectedKey = null;
  } else if (activeKeyCandidate && reconciledMap[activeKeyCandidate]) {
    selectedKey = activeKeyCandidate;
  } else if (!bucket.explicitNew && serverThreads.length > 0 && options.autoSelectFirst !== false) {
    selectedKey = serverThreads[0].key;
  }

  store[scopeKey] = {
    activeKey: selectedKey,
    explicitNew: selectedKey ? false : Boolean(bucket.explicitNew),
    threads: trimThreads(reconciledMap),
  };
  writeStore(storage, store);

  const threads = Object.values(store[scopeKey].threads).sort(
    (a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0)
  );
  const selectedThread = selectedKey ? store[scopeKey].threads[selectedKey] || null : null;
  return { threads, selectedThread, selectedKey };
}
