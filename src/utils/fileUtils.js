import JSZip from 'jszip';

/**
 * Generates a unique identifier for an uploaded file entry.
 */
export function generateFileId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `pdf_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Checks whether a File object looks like a PDF document.
 */
export function isPdfFile(file) {
  if (!file) return false;
  const mimeMatch = file.type === 'application/pdf';
  const extMatch = /\.pdf$/i.test(file.name || '');
  return mimeMatch || extMatch;
}

/**
 * Formats a byte count into a human-readable file size string.
 */
export function formatFileSize(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value >= 100 ? value.toFixed(0) : value.toFixed(value >= 10 ? 1 : 2)} ${units[unitIndex]}`;
}

/**
 * Converts an input filename like "report v1.pdf" into "report v1.txt" or ".md".
 */
export function sanitizeOutputName(filename, extension = 'txt') {
  const base = (filename || 'document')
    .replace(/\.pdf$/i, '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .trim();
  return `${base || 'document'}.${extension}`;
}

/**
 * Returns a deduplicated filename inside a ZIP archive.
 */
export function uniqueZipName(desiredName, usedNames) {
  if (!usedNames.has(desiredName)) {
    usedNames.add(desiredName);
    return desiredName;
  }
  const dotIdx = desiredName.lastIndexOf('.');
  const stem = dotIdx > 0 ? desiredName.slice(0, dotIdx) : desiredName;
  const ext = dotIdx > 0 ? desiredName.slice(dotIdx) : '';
  let counter = 2;
  let candidate = `${stem}_${counter}${ext}`;
  while (usedNames.has(candidate)) {
    counter += 1;
    candidate = `${stem}_${counter}${ext}`;
  }
  usedNames.add(candidate);
  return candidate;
}

/**
 * Triggers a browser download for plain text or markdown content.
 */
export function downloadTextFile(content, filename, mimeType = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Bundles multiple { name, content } entries into a ZIP and triggers download.
 */
export async function downloadZipArchive(entries, zipFilename = 'ai-ready-pdfs.zip') {
  const zip = new JSZip();
  const usedNames = new Set();

  for (const entry of entries) {
    if (!entry || typeof entry.content !== 'string') continue;
    const safeName = uniqueZipName(entry.name, usedNames);
    zip.file(safeName, entry.content);
  }

  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = zipFilename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Copies text to clipboard using the Clipboard API with an execCommand fallback.
 */
export async function copyToClipboard(text) {
  if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy fallback
    }
  }

  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.left = '-9999px';
  document.body.appendChild(textarea);
  textarea.select();
  let success = false;
  try {
    success = document.execCommand('copy');
  } catch {
    success = false;
  }
  document.body.removeChild(textarea);
  return success;
}

/**
 * Returns an advisory warning for large files without imposing an arbitrary block.
 */
export function getMemoryAdvisory(fileSizeBytes) {
  const mb = fileSizeBytes / (1024 * 1024);
  if (mb >= 250) {
    return {
      level: 'high',
      message: 'Very large PDF. Processing may consume significant browser memory; consider disabling OCR or closing other tabs.',
    };
  }
  if (mb >= 100) {
    return {
      level: 'medium',
      message: 'Large PDF detected. Page-by-page streaming will be used to reduce peak memory usage.',
    };
  }
  return null;
}

/**
 * Reads a File into a Uint8Array with graceful OOM error translation.
 */
export async function readFileBytes(file) {
  try {
    const buffer = await file.arrayBuffer();
    return new Uint8Array(buffer);
  } catch (err) {
    const message = err?.message || '';
    if (/memory|allocation|buffer|array/i.test(message)) {
      throw new Error(
        `Browser ran out of memory while reading "${file.name}" (${formatFileSize(file.size)}). Try closing other tabs or processing fewer files at once.`
      );
    }
    throw new Error(`Could not read "${file.name}": ${message || 'Unknown file read error.'}`);
  }
}
