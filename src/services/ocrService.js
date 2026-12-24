import { createWorker } from 'tesseract.js';

let activeWorker = null;
let activeLang = null;
let progressCallback = null;

/**
 * Normalizes Tesseract logger status messages into user-friendly strings.
 */
function formatOcrStatus(status = '') {
  if (/loading tesseract core/i.test(status)) return 'Loading OCR engine...';
  if (/initializing tesseract/i.test(status)) return 'Initializing OCR engine...';
  if (/loading language traineddata/i.test(status)) return 'Loading OCR language pack...';
  if (/initializing api/i.test(status)) return 'Preparing OCR recognition...';
  if (/recognizing text/i.test(status)) return 'Recognizing text in page image...';
  return status ? status.charAt(0).toUpperCase() + status.slice(1) : 'Running OCR...';
}

/**
 * Lazily initializes and caches a Tesseract.js worker for the requested language.
 */
async function ensureOcrWorker(language = 'eng', onProgress) {
  progressCallback = onProgress || null;

  if (activeWorker && activeLang === language) {
    return activeWorker;
  }

  if (activeWorker) {
    await terminateOcrWorker();
  }

  if (progressCallback) {
    progressCallback({ progress: 0.05, status: `Initializing OCR (${language})...` });
  }

  try {
    const worker = await createWorker(language, 1, {
      logger: (msg) => {
        if (!progressCallback || !msg) return;
        const pct = typeof msg.progress === 'number' ? Math.max(0, Math.min(1, msg.progress)) : 0;
        progressCallback({
          progress: pct,
          status: formatOcrStatus(msg.status),
        });
      },
    });

    activeWorker = worker;
    activeLang = language;
    return worker;
  } catch (err) {
    activeWorker = null;
    activeLang = null;
    const msg = err?.message || '';
    if (/network|fetch|failed to load/i.test(msg)) {
      throw new Error(
        `Could not download the "${language}" OCR language pack. Check your internet connection once (Tesseract caches it locally afterward) or switch OCR mode to "Skip OCR".`
      );
    }
    throw new Error(`OCR initialization failed: ${msg || 'Unknown Tesseract error.'}`);
  }
}

/**
 * Executes OCR on an HTMLCanvasElement and returns text + confidence metrics.
 */
export async function recognizeCanvas(canvas, { language = 'eng', onProgress, signal } = {}) {
  if (signal?.aborted) {
    throw new DOMException('OCR cancelled', 'AbortError');
  }

  const worker = await ensureOcrWorker(language, onProgress);

  if (signal?.aborted) {
    throw new DOMException('OCR cancelled', 'AbortError');
  }

  try {
    const { data } = await worker.recognize(canvas);
    const text = (data?.text || '').trim();
    const confidence = typeof data?.confidence === 'number' ? Math.round(data.confidence) : 0;
    const wordsCount = Array.isArray(data?.words) ? data.words.length : text ? text.split(/\s+/).length : 0;
    const linesCount = Array.isArray(data?.lines) ? data.lines.length : text ? text.split('\n').length : 0;

    return {
      text,
      confidence,
      wordsCount,
      linesCount,
    };
  } catch (err) {
    if (signal?.aborted) {
      throw new DOMException('OCR cancelled', 'AbortError');
    }
    throw new Error(`OCR failed on page image: ${err?.message || 'Unknown error.'}`);
  } finally {
    progressCallback = null;
  }
}

/**
 * Releases the active Tesseract worker and its WASM heap memory.
 */
export async function terminateOcrWorker() {
  progressCallback = null;
  if (activeWorker) {
    const workerToClose = activeWorker;
    activeWorker = null;
    activeLang = null;
    try {
      await workerToClose.terminate();
    } catch {
      // Ignore termination errors during cleanup
    }
  }
}
