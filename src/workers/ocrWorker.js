/**
 * Dedicated Text-Processing & OCR Post-Processing Worker
 *
 * Offloads heavy cross-page header/footer detection, OCR deduplication,
 * text cleaning, and token estimation from the main UI thread so large
 * PDFs stay responsive. Tesseract.js runs its own internal WASM worker,
 * and this worker cleans/merges the resulting pages asynchronously.
 */
import { cleanAndFormatDocument, deduplicateOcrText } from '../services/textCleaner.js';
import { compareTextMetrics } from '../services/tokenEstimator.js';

if (typeof self !== 'undefined' && typeof self.postMessage === 'function' && typeof window === 'undefined') {
  self.onmessage = (event) => {
    const { id, type, payload } = event.data || {};
    try {
      if (type === 'CLEAN_AND_ESTIMATE') {
        const { filename, pages, rawCharCount, options } = payload;
        const cleaned = cleanAndFormatDocument(filename, pages, options);
        const metrics = compareTextMetrics(rawCharCount, cleaned.plainText);
        self.postMessage({ id, ok: true, result: { ...cleaned, metrics } });
      } else if (type === 'DEDUPE_OCR') {
        const { ocrText, existingText } = payload;
        const deduped = deduplicateOcrText(ocrText, existingText);
        self.postMessage({ id, ok: true, result: deduped });
      } else {
        self.postMessage({ id, ok: false, error: `Unknown worker action: ${type}` });
      }
    } catch (err) {
      self.postMessage({
        id,
        ok: false,
        error: err?.message || 'Worker processing error',
      });
    }
  };
}

let sharedWorker = null;
let messageSeq = 0;
const pending = new Map();

function getWorker() {
  if (sharedWorker) return sharedWorker;
  if (typeof Worker === 'undefined') return null;
  try {
    sharedWorker = new Worker(new URL('./ocrWorker.js', import.meta.url), { type: 'module' });
    sharedWorker.onmessage = (event) => {
      const { id, ok, result, error } = event.data || {};
      const entry = pending.get(id);
      if (!entry) return;
      pending.delete(id);
      if (ok) entry.resolve(result);
      else entry.reject(new Error(error || 'Worker task failed'));
    };
    sharedWorker.onerror = (err) => {
      for (const [, entry] of pending) {
        entry.reject(new Error(err?.message || 'Worker crashed'));
      }
      pending.clear();
      sharedWorker = null;
    };
    return sharedWorker;
  } catch {
    return null;
  }
}

/**
 * Cleans a document and calculates token estimates inside the background worker,
 * falling back transparently to the main thread if Web Workers are unavailable.
 */
export async function cleanDocumentOffThread(filename, pages, rawCharCount, options = {}) {
  const worker = getWorker();
  if (!worker) {
    const cleaned = cleanAndFormatDocument(filename, pages, options);
    const metrics = compareTextMetrics(rawCharCount, cleaned.plainText);
    return { ...cleaned, metrics };
  }

  return new Promise((resolve, reject) => {
    messageSeq += 1;
    const id = messageSeq;
    pending.set(id, { resolve, reject });
    worker.postMessage({
      id,
      type: 'CLEAN_AND_ESTIMATE',
      payload: { filename, pages, rawCharCount, options },
    });
  }).catch(() => {
    // Graceful fallback to main thread if worker serialization or loading fails
    const cleaned = cleanAndFormatDocument(filename, pages, options);
    const metrics = compareTextMetrics(rawCharCount, cleaned.plainText);
    return { ...cleaned, metrics };
  });
}

/**
 * Terminates the shared post-processing worker to release memory.
 */
export function terminateProcessingWorker() {
  if (sharedWorker) {
    sharedWorker.terminate();
    sharedWorker = null;
  }
  pending.clear();
}
