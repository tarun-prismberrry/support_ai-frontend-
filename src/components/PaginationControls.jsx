"use client";

export default function PaginationControls({
  totalCount = null,
  returnedCount = 0,
  rangeStart = null,
  rangeEnd = null,
  hasNext = false,
  hasPrevious = false,
  loading = false,
  pageSize = null,
  pageSizeOptions = [10, 20, 50],
  onPrevious,
  onNext,
  onPageSizeChange = null,
  compact = false,
}) {
  const safeCount = Number(returnedCount || 0);
  const start =
    safeCount > 0 ? (typeof rangeStart === "number" && rangeStart > 0 ? rangeStart : 1) : 0;
  const end =
    safeCount > 0 ? (typeof rangeEnd === "number" && rangeEnd >= start ? rangeEnd : start + safeCount - 1) : 0;

  let summaryText = "No records";
  if (safeCount > 0) {
    if (typeof totalCount === "number") {
      summaryText = `Showing ${start}–${end} of ${totalCount}`;
    } else if (hasNext) {
      summaryText = `Showing ${start}–${end} · more results exist`;
    } else {
      summaryText = `Showing ${start}–${end}`;
    }
  } else if (typeof totalCount === "number") {
    summaryText = `0 of ${totalCount} matching`;
  }

  return (
    <div className={`pagination-bar ${compact ? "pagination-bar-compact" : ""}`}>
      <span className="pagination-summary">
        {loading ? "Loading page..." : summaryText}
      </span>

      <div className="pagination-actions">
        {typeof pageSize === "number" && onPageSizeChange && (
          <label className="pagination-size-label">
            <span>Rows</span>
            <select
              aria-label="Items per page"
              value={pageSize}
              disabled={loading}
              onChange={(e) => onPageSizeChange(Number(e.target.value))}
            >
              {pageSizeOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </label>
        )}

        <button
          type="button"
          className="btn btn-ghost btn-sm"
          disabled={!hasPrevious || loading}
          onClick={onPrevious}
        >
          ← Previous
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          disabled={!hasNext || loading}
          onClick={onNext}
        >
          Next →
        </button>
      </div>
    </div>
  );
}
