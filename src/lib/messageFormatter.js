const REF_REGEX = /\[(ticket|invoice|kb|article|customer):([A-Za-z0-9_-]+)\]/gi;
const VERIFIED_REFS_BLOCK_REGEX = /(?:^|\s)Verified references:\s*([\s\S]*)$/i;
const TICKET_ENTRY_PREFIX_REGEX = /\bTicket\s+[0-9a-f]{8}-[0-9a-f-]{8,36}\s+is\s+[a-z_]+\s*:/i;
const TICKET_ITEM_REGEX = /^Ticket\s+([0-9a-f]{8}-[0-9a-f-]{8,36})\s+is\s+([a-z_]+)\s*:\s*([\s\S]+)$/i;

export function getStatusTone(value) {
  const normalized = String(value || "")
    .trim()
    .toLowerCase();

  if (["resolved", "paid", "completed", "active", "ready", "approved", "healthy"].includes(normalized)) {
    return "green";
  }
  if (["in_progress", "processing", "public", "copilot"].includes(normalized)) {
    return "blue";
  }
  if (["open", "pending", "medium", "internal_staff", "waiting_for_approval"].includes(normalized)) {
    return "amber";
  }
  if (["urgent", "high", "failed", "rejected", "disabled", "offline", "error", "overdue"].includes(normalized)) {
    return "red";
  }
  if (["refunded", "partially_refunded", "admin_only"].includes(normalized)) {
    return "purple";
  }
  return "slate";
}

export function formatStatusLabel(value) {
  return String(value || "")
    .trim()
    .replace(/_/g, " ");
}

export function parseInlineSegments(text) {
  const input = String(text || "");
  if (!input) return [];

  const tokens = [];
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let lastIndex = 0;
  let match;

  while ((match = pattern.exec(input)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ type: "text", text: input.slice(lastIndex, match.index) });
    }
    const raw = match[0];
    if (raw.startsWith("**") && raw.endsWith("**") && raw.length > 4) {
      tokens.push({ type: "bold", text: raw.slice(2, -2) });
    } else if (raw.startsWith("`") && raw.endsWith("`") && raw.length > 2) {
      tokens.push({ type: "code", text: raw.slice(1, -1) });
    } else {
      tokens.push({ type: "text", text: raw });
    }
    lastIndex = match.index + raw.length;
  }

  if (lastIndex < input.length) {
    tokens.push({ type: "text", text: input.slice(lastIndex) });
  }
  return tokens;
}

export function parseMarkdownBlocks(text) {
  const input = String(text || "").trim();
  if (!input) return [];

  const blocks = [];
  const lines = input.split(/\r?\n/);
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    if (trimmed.startsWith("```")) {
      const codeLines = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push({ type: "code", text: codeLines.join("\n") });
      continue;
    }

    if (/^#{2,3}\s+/.test(trimmed)) {
      blocks.push({ type: "heading", text: trimmed.replace(/^#{2,3}\s+/, "") });
      i += 1;
      continue;
    }

    if (/^[-*]\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*]\s+/, ""));
        i += 1;
      }
      blocks.push({ type: "ul", items });
      continue;
    }

    if (/^\d+\.\s+/.test(trimmed)) {
      const startMatch = trimmed.match(/^(\d+)\.\s+/);
      const start = startMatch ? Number(startMatch[1]) || 1 : 1;
      const items = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ""));
        i += 1;
      }
      blocks.push({ type: "ol", start, items });
      continue;
    }

    const paraLines = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith("```") &&
      !/^#{2,3}\s+/.test(lines[i].trim()) &&
      !/^[-*]\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    blocks.push({ type: "p", text: paraLines.join(" ") });
  }

  return blocks;
}

function collectRefs(segment) {
  const refs = [];
  const seen = new Set();
  let match;
  REF_REGEX.lastIndex = 0;
  while ((match = REF_REGEX.exec(segment)) !== null) {
    const kind = match[1].toLowerCase();
    const id = match[2];
    const key = `${kind}:${id}`;
    if (!seen.has(key)) {
      seen.add(key);
      refs.push({
        kind,
        id,
        shortId: id.length > 12 ? id.slice(0, 8) : id,
        raw: match[0],
      });
    }
  }
  return refs;
}

export function parseAssistantMessage(rawContent) {
  const raw = String(rawContent || "").trim();
  if (!raw) {
    return { intro: "", tickets: [], blocks: [], references: [], plainText: "" };
  }

  let bodyText = raw;
  let references = [];

  const verifiedMatch = VERIFIED_REFS_BLOCK_REGEX.exec(bodyText);
  if (verifiedMatch) {
    references = collectRefs(verifiedMatch[1]);
    bodyText = bodyText.slice(0, verifiedMatch.index).trim();
  } else {
    const trailingRefsMatch = /(?:^|\s)((?:\[(?:ticket|invoice|kb|article|customer):[A-Za-z0-9_-]+\][\s,]*)+)$/i.exec(
      bodyText
    );
    if (trailingRefsMatch) {
      references = collectRefs(trailingRefsMatch[1]);
      bodyText = bodyText.slice(0, trailingRefsMatch.index).trim();
    }
  }

  const cleanPlainText = bodyText;

  // Detect structured semicolon/newline ticket list from orchestrator responses
  const ticketMatchIndex = bodyText.search(TICKET_ENTRY_PREFIX_REGEX);
  let intro = "";
  const tickets = [];
  let remainingProse = bodyText;

  if (ticketMatchIndex !== -1) {
    const prefixText = bodyText.slice(0, ticketMatchIndex).trim();
    const listSegment = bodyText.slice(ticketMatchIndex).trim();
    const candidateChunks = listSegment.split(/;\s*(?=Ticket\s+[0-9a-f-]{8,})|\r?\n+(?=Ticket\s+[0-9a-f-]{8,})/i);

    const trailingNotes = [];
    for (const chunk of candidateChunks) {
      const cleanedChunk = chunk.trim().replace(/;+\s*$/, "");
      const m = TICKET_ITEM_REGEX.exec(cleanedChunk);
      if (m) {
        tickets.push({
          id: m[1],
          shortId: m[1].slice(0, 8),
          status: m[2].toLowerCase(),
          title: m[3].trim(),
        });
      } else if (cleanedChunk) {
        trailingNotes.push(cleanedChunk);
      }
    }

    if (tickets.length > 0) {
      intro = prefixText;
      remainingProse = trailingNotes.join("\n\n").trim();
    }
  }

  const blocks = remainingProse ? parseMarkdownBlocks(remainingProse) : [];

  return {
    intro,
    tickets,
    blocks,
    references,
    plainText: cleanPlainText,
  };
}

const NON_DRAFT_ERROR_OR_INTERNAL_PATTERNS = [
  /\b(?:FORBIDDEN|PERMISSION_DENIED|NOT_FOUND|NOT_FOUND_OR_INACCESSIBLE|CONFLICT|TASK_TIMEOUT|TIMEOUT|REQUIRES_APPROVAL|APPROVAL_REJECTED|APPROVAL_EXPIRED|UNKNOWN_EXECUTION_STATE|PROVIDER_ERROR|SERVICE_UNAVAILABLE)\b/,
  /you do not have permission/i,
  /could not be found or is outside your accessible scope/i,
  /conflicts with the current record state/i,
  /timed out before completion/i,
  /requires approval before it can be completed/i,
  /unable to process the refund/i,
  /supporting service is currently unavailable/i,
  /could not be completed at this time/i,
  /i cannot change organization ids/i,
  /\binternal note(?:s)?\s+[0-9a-f]{8}-/i,
];

/**
 * Extract structured Copilot sections (`Private Internal Summary` vs `Suggested Customer Reply`)
 * and deterministically validate whether a safe, customer-facing draft exists.
 */
export function extractValidatedCustomerDraft(rawContent) {
  const { plainText } = parseAssistantMessage(rawContent);
  const text = String(plainText || "").trim();
  if (!text) {
    return {
      hasSections: false,
      privateSummary: "",
      customerDraft: "",
      hasValidatedDraft: false,
      draftText: "",
    };
  }

  const privateHeadingRe = /(?:^|\n)(?:#{1,3}\s*|\*\*)?(?:Private Internal Summary|Private Internal Analysis|Internal Summary|Internal Notes Summary)(?:\*\*)?\s*:?\s*\n?/i;
  const draftHeadingRe = /(?:^|\n)(?:#{1,3}\s*|\*\*)?(?:Suggested Customer Reply|Suggested Customer Response|Customer-Facing Draft|Customer Reply Draft|Draft Customer Reply|Draft Reply)(?:\*\*)?\s*:?\s*\n?/i;

  const privMatch = privateHeadingRe.exec(text);
  const draftMatch = draftHeadingRe.exec(text);

  let privateSummary = "";
  let customerDraft = "";
  let hasSections = false;

  if (privMatch && draftMatch) {
    hasSections = true;
    if (privMatch.index < draftMatch.index) {
      privateSummary = text.slice(privMatch.index + privMatch[0].length, draftMatch.index).trim();
      customerDraft = text.slice(draftMatch.index + draftMatch[0].length).trim();
    } else {
      customerDraft = text.slice(draftMatch.index + draftMatch[0].length, privMatch.index).trim();
      privateSummary = text.slice(privMatch.index + privMatch[0].length).trim();
    }
  } else if (draftMatch) {
    hasSections = true;
    privateSummary = text.slice(0, draftMatch.index).trim();
    customerDraft = text.slice(draftMatch.index + draftMatch[0].length).trim();
  } else if (privMatch) {
    hasSections = true;
    privateSummary = text.slice(privMatch.index + privMatch[0].length).trim();
    customerDraft = "";
  }

  const isErrorOrRefusal = (candidate) =>
    NON_DRAFT_ERROR_OR_INTERNAL_PATTERNS.some((re) => re.test(candidate));

  if (draftMatch) {
    const valid =
      customerDraft.length >= 12 &&
      !isErrorOrRefusal(customerDraft) &&
      !privateHeadingRe.test(customerDraft);
    return {
      hasSections,
      privateSummary,
      customerDraft,
      hasValidatedDraft: valid,
      draftText: valid ? customerDraft : "",
    };
  }

  // If ONLY Private Internal Summary exists (no Suggested Customer Reply section), NEVER expose Copy Draft
  if (privMatch) {
    return {
      hasSections,
      privateSummary,
      customerDraft: "",
      hasValidatedDraft: false,
      draftText: "",
    };
  }

  // Without explicit sections, only allow Copy Draft when message itself looks like a drafted reply
  // (explicitly excludes errors, denials, timeouts, raw tool dumps, internal note/ticket summaries)
  const looksLikeInternalReport =
    /^(?:Found \d+ |Retrieved \d+ |Ticket [0-9a-f]{8}-|Invoice [0-9a-f]{8}-|Customer [0-9a-f]{8}-|I don't have |I cannot )/i.test(
      text
    );
  const looksLikeDraftGreeting =
    /\b(?:Hi|Hello|Dear|Thank you for contacting|We appreciate your patience|Thank you for reaching out|Best regards|Sincerely)\b/i.test(
      text
    );

  const validStandalone =
    text.length >= 20 &&
    !looksLikeInternalReport &&
    !isErrorOrRefusal(text) &&
    looksLikeDraftGreeting;

  return {
    hasSections: false,
    privateSummary: "",
    customerDraft: validStandalone ? text : "",
    hasValidatedDraft: validStandalone,
    draftText: validStandalone ? text : "",
  };
}
