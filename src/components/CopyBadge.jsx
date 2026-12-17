"use client";

import { useState } from "react";
import { formatShortId } from "../lib/supportHelpers";

export default function CopyBadge({
  value,
  label = "",
  short = false,
  shortLength = 8,
  title = "",
}) {
  const [copied, setCopied] = useState(false);

  if (!value) {
    return (
      <span className="dev-id-empty">
        {label ? `${label}: ` : ""}
        <em>none</em>
      </span>
    );
  }

  const text = String(value);
  const display = short ? `#${formatShortId(text, shortLength)}` : text;

  async function handleCopy(e) {
    e.stopPropagation();
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1400);
      }
    } catch {
      // Clipboard blocked in insecure contexts
    }
  }

  return (
    <span className="copy-badge" title={title || text}>
      {label && <span className="copy-badge-label">{label}</span>}
      <code className="copy-badge-code">{display}</code>
      <button
        type="button"
        className={`copy-badge-btn ${copied ? "copied" : ""}`}
        onClick={handleCopy}
        aria-label={`Copy ${label || "ID"} ${text}`}
        title={`Copy ${text}`}
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </span>
  );
}
