import { extractPdfDocument } from './pdfExtractor.js';
import { terminateOcrWorker } from './ocrService.js';
import { cleanDocumentOffThread } from '../workers/ocrWorker.js';
import { formatProcessingError } from '../utils/formatUtils.js';

/**
 * Processes a batch of uploaded PDF items sequentially to keep browser
 * peak memory usage predictable while reporting live per-file and global progress.
 */
export async function processPdfBatch(items, options = {}, callbacks = {}) {
  const {
    signal,
    onFileUpdate,
    onDashboardUpdate,
  } = callbacks;

  const startedAt = Date.now();
  let completedCount = 0;
  let failedCount = 0;
  let totalPagesAcrossBatch = items.reduce((sum, item) => sum + (item.pageCount || 0), 0);
  let processedPagesAcrossBatch = 0;

  try {
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (signal?.aborted) {
        onFileUpdate?.(item.id, {
          status: 'cancelled',
          statusMessage: 'Cancelled before processing.',
        });
        continue;
      }

      const fileStartedAt = Date.now();
      let knownFilePages = item.pageCount || 0;
      let lastReportedPage = 0;

      onFileUpdate?.(item.id, {
        status: 'processing',
        progress: 2,
        statusMessage: 'Reading PDF structure...',
        error: null,
      });

      onDashboardUpdate?.({
        activeFileName: item.name,
        statusMessage: `Processing ${i + 1} of ${items.length}: ${item.name}`,
        elapsedMs: Date.now() - startedAt,
      });

      try {
        const extraction = await extractPdfDocument(
          item.file,
          {
            ocrMode: options.ocrMode || 'auto',
            ocrLanguage: options.ocrLanguage || 'eng',
          },
          {
            signal,
            onProgress: ({ currentPage, totalPages, phase, message }) => {
              if (knownFilePages === 0 && totalPages > 0) {
                knownFilePages = totalPages;
                totalPagesAcrossBatch += totalPages;
              }
              if (currentPage > lastReportedPage) {
                processedPagesAcrossBatch += currentPage - lastReportedPage;
                lastReportedPage = currentPage;
              }

              const filePct =
                totalPages > 0
                  ? Math.min(92, Math.round((currentPage / totalPages) * 90) + 2)
                  : 5;

              onFileUpdate?.(item.id, {
                status: phase === 'ocr' ? 'ocr' : 'processing',
                pageCount: totalPages,
                currentPage,
                progress: filePct,
                statusMessage: message,
              });

              const globalPct =
                items.length > 0
                  ? Math.min(
                      99,
                      Math.round(((i + (totalPages > 0 ? currentPage / totalPages : 0)) / items.length) * 100)
                    )
                  : 0;

              onDashboardUpdate?.({
                activeFileName: item.name,
                overallProgress: globalPct,
                processedPages: processedPagesAcrossBatch,
                totalPages: totalPagesAcrossBatch,
                statusMessage: `${item.name}: ${message}`,
                elapsedMs: Date.now() - startedAt,
              });
            },
            onOcrProgress: ({ page, totalPages, progress, status }) => {
              onDashboardUpdate?.({
                ocrActive: true,
                ocrProgress: Math.round(progress * 100),
                ocrMessage: `Page ${page}/${totalPages} — ${status}`,
                elapsedMs: Date.now() - startedAt,
              });
            },
          }
        );

        if (signal?.aborted) {
          throw new DOMException('Cancelled', 'AbortError');
        }

        // Clean text, remove repeated headers/footers, and estimate tokens in Web Worker
        onFileUpdate?.(item.id, {
          status: 'cleaning',
          progress: 95,
          statusMessage: 'Cleaning formatting & estimating tokens...',
        });

        onDashboardUpdate?.({
          ocrActive: false,
          ocrProgress: 0,
          ocrMessage: '',
          statusMessage: `Optimizing text for ${item.name}...`,
          elapsedMs: Date.now() - startedAt,
        });

        const cleaned = await cleanDocumentOffThread(
          item.name,
          extraction.pages,
          extraction.rawCharCount,
          {
            removeHeadersFooters: options.removeHeadersFooters !== false,
            removeDecorations: options.removeDecorations !== false,
            dehyphenate: options.dehyphenate !== false,
          }
        );

        const durationMs = Date.now() - fileStartedAt;
        completedCount += 1;

        onFileUpdate?.(item.id, {
          status: 'done',
          progress: 100,
          pageCount: extraction.totalPages,
          currentPage: extraction.totalPages,
          statusMessage: `Completed in ${(durationMs / 1000).toFixed(1)}s`,
          durationMs,
          error: null,
          result: {
            id: item.id,
            name: item.name,
            size: item.size,
            status: 'done',
            pageCount: extraction.totalPages,
            plainText: cleaned.plainText,
            markdownText: cleaned.markdownText,
            pages: cleaned.pages,
            metrics: cleaned.metrics,
            cleaningSummary: cleaned.cleaningSummary,
            stats: extraction.stats,
            durationMs,
          },
        });
      } catch (err) {
        if (signal?.aborted || err?.name === 'AbortError') {
          onFileUpdate?.(item.id, {
            status: 'cancelled',
            statusMessage: 'Processing cancelled.',
            error: null,
          });
          // Mark remaining unprocessed items cancelled
          for (let rest = i + 1; rest < items.length; rest += 1) {
            onFileUpdate?.(items[rest].id, {
              status: 'cancelled',
              statusMessage: 'Cancelled before processing.',
              error: null,
            });
          }
          break;
        }

        failedCount += 1;
        const friendlyError = formatProcessingError(err, item.name);
        onFileUpdate?.(item.id, {
          status: 'error',
          progress: 0,
          statusMessage: 'Failed',
          error: friendlyError,
        });
      }

      const globalAfter = Math.round(((i + 1) / items.length) * 100);
      onDashboardUpdate?.({
        overallProgress: globalAfter,
        completedCount,
        failedCount,
        processedPages: processedPagesAcrossBatch,
        totalPages: totalPagesAcrossBatch,
        ocrActive: false,
        elapsedMs: Date.now() - startedAt,
      });
    }
  } finally {
    // Always terminate Tesseract WASM worker at end of batch to free memory
    await terminateOcrWorker();
    onDashboardUpdate?.({
      ocrActive: false,
      ocrProgress: 0,
      ocrMessage: '',
      activeFileName: '',
      elapsedMs: Date.now() - startedAt,
    });
  }

  return {
    completedCount,
    failedCount,
    durationMs: Date.now() - startedAt,
    cancelled: Boolean(signal?.aborted),
  };
}
