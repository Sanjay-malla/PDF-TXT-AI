/**
 * Formats integers with locale-aware thousand separators.
 */
export function formatNumber(value) {
  if (!Number.isFinite(value)) return '0';
  return Math.round(value).toLocaleString('en-US');
}

/**
 * Formats a compact number (e.g., 12.4K, 1.2M) when space is tight.
 */
export function formatCompactNumber(value) {
  if (!Number.isFinite(value)) return '0';
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 10_000) return `${(value / 1_000).toFixed(1)}K`;
  return formatNumber(value);
}

/**
 * Formats duration in milliseconds to a readable clock string (e.g. "1.4s", "2m 08s").
 */
export function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '0.0s';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const totalSeconds = ms / 1000;
  if (totalSeconds < 60) return `${totalSeconds.toFixed(1)}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = Math.round(totalSeconds % 60);
  if (minutes < 60) return `${minutes}m ${String(seconds).padStart(2, '0')}s`;
  const hours = Math.floor(minutes / 60);
  const remMinutes = minutes % 60;
  return `${hours}h ${String(remMinutes).padStart(2, '0')}m`;
}

/**
 * Formats a percentage value safely.
 */
export function formatPercent(value, decimals = 1) {
  if (!Number.isFinite(value)) return '0%';
  return `${value.toFixed(decimals)}%`;
}

/**
 * Escapes special regex characters in a literal search string.
 */
export function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Yields briefly to the browser event loop so the UI stays responsive during batch loops.
 */
export function yieldToMain() {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

/**
 * Formats a PDF processing error into a clear, actionable message.
 */
export function formatProcessingError(err, filename = '') {
  const raw = err?.message || String(err || 'Unknown error');
  if (err?.name === 'PasswordException' || /password/i.test(raw)) {
    return `"${filename}" is password-protected. Please remove the password before converting.`;
  }
  if (err?.name === 'InvalidPDFException' || /invalid pdf|corrupted/i.test(raw)) {
    return `"${filename}" appears to be corrupted or not a valid PDF file.`;
  }
  if (/memory|allocation|out of memory|canvas/i.test(raw)) {
    return `Insufficient browser memory while processing "${filename}". Try closing other tabs or skipping OCR.`;
  }
  if (/abort|cancel/i.test(raw)) {
    return 'Processing cancelled by user.';
  }
  return raw;
}
