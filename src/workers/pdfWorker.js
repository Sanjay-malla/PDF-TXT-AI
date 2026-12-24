/**
 * PDF.js Web Worker Configuration
 *
 * Uses Vite's static asset URL resolution to bundle the local PDF.js worker
 * directly into the build output — zero CDN requests, works fully offline.
 */
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

let configured = false;

/**
 * Configures pdfjs-dist to execute PDF parsing and stream decoding
 * inside a dedicated Web Worker.
 */
export function configurePdfWorker(pdfjsLib) {
  if (!pdfjsLib || configured) return;
  if (pdfjsLib.GlobalWorkerOptions) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
    configured = true;
  }
}

export function getPdfWorkerUrl() {
  return pdfWorkerUrl;
}
