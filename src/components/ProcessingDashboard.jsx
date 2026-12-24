import React from 'react';
import { Play, Square, Activity, ScanText, RefreshCw } from 'lucide-react';
import ProgressBar from './ProgressBar.jsx';
import TokenCounter from './TokenCounter.jsx';
import { formatDuration, formatNumber, formatCompactNumber } from '../utils/formatUtils.js';

export default function ProcessingDashboard({
  files,
  isProcessing,
  dashboardState,
  aggregateMetrics,
  onStartProcessing,
  onCancelProcessing,
  onReprocessAll,
}) {
  if (!files || files.length === 0) return null;

  const totalPdfs = files.length;
  const totalPages = files.reduce((sum, f) => sum + (f.pageCount || 0), 0);
  const successfulCount = files.filter((f) => f.status === 'done').length;
  const failedCount = files.filter((f) => f.status === 'error').length;
  const pendingCount = files.filter(
    (f) => f.status === 'ready' || f.status === 'cancelled' || f.status === 'error'
  ).length;

  const cleanedChars = aggregateMetrics?.cleanedChars || 0;
  const estTokens = aggregateMetrics?.estimatedTokens || 0;

  return (
    <section id="dashboard" className="section">
      <div className="section-card">
        <div className="section-header">
          <div>
            <h2 className="section-title">
              <Activity size={18} />
              <span>Processing Dashboard</span>
            </h2>
            <p className="section-subtitle">
              {isProcessing
                ? dashboardState.statusMessage || 'Processing documents locally...'
                : successfulCount === totalPdfs
                ? 'All uploaded PDFs have been extracted and cleaned.'
                : `${pendingCount} file${pendingCount === 1 ? '' : 's'} ready to convert.`}
            </p>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {!isProcessing ? (
              <>
                {successfulCount > 0 && pendingCount === 0 && (
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={onReprocessAll}
                  >
                    <RefreshCw size={15} />
                    <span>Re-run with Options</span>
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={onStartProcessing}
                  disabled={totalPdfs === 0}
                >
                  <Play size={15} />
                  <span>
                    {pendingCount > 0 && successfulCount > 0
                      ? `Convert Remaining (${pendingCount})`
                      : `Convert ${totalPdfs === 1 ? 'PDF' : `All ${totalPdfs} PDFs`}`}
                  </span>
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn btn-danger"
                onClick={onCancelProcessing}
              >
                <Square size={14} />
                <span>Cancel Processing</span>
              </button>
            )}
          </div>
        </div>

        <div className="stats-grid">
          <div className="stat-box">
            <div className="stat-label">Uploaded PDFs</div>
            <div className="stat-value">{formatNumber(totalPdfs)}</div>
          </div>

          <div className="stat-box">
            <div className="stat-label">Total Pages</div>
            <div className="stat-value">{totalPages > 0 ? formatNumber(totalPages) : '—'}</div>
            {isProcessing && dashboardState.processedPages > 0 && (
              <div className="stat-sub">{formatNumber(dashboardState.processedPages)} extracted</div>
            )}
          </div>

          <div className="stat-box">
            <div className="stat-label">Extracted Characters</div>
            <div className="stat-value">{formatCompactNumber(cleanedChars)}</div>
            {cleanedChars >= 10000 && (
              <div className="stat-sub">{formatNumber(cleanedChars)} exact</div>
            )}
          </div>

          <div className="stat-box">
            <div className="stat-label">Est. Tokens</div>
            <div className="stat-value">~{formatCompactNumber(estTokens)}</div>
            <div className="stat-sub">approximate</div>
          </div>

          <div className="stat-box">
            <div className="stat-label">Successful</div>
            <div className={`stat-value ${successfulCount > 0 ? 'success' : ''}`}>
              {formatNumber(successfulCount)}
            </div>
          </div>

          <div className="stat-box">
            <div className="stat-label">Failed</div>
            <div className={`stat-value ${failedCount > 0 ? 'danger' : ''}`}>
              {formatNumber(failedCount)}
            </div>
          </div>

          <div className="stat-box">
            <div className="stat-label">Duration</div>
            <div className="stat-value">{formatDuration(dashboardState.elapsedMs)}</div>
          </div>
        </div>

        <div className="dashboard-progress-stack">
          <ProgressBar
            label={
              isProcessing
                ? dashboardState.statusMessage || 'Extracting documents...'
                : successfulCount === totalPdfs
                ? 'Batch complete'
                : 'Overall progress'
            }
            value={isProcessing ? dashboardState.overallProgress : Math.round((successfulCount / totalPdfs) * 100)}
            variant={!isProcessing && successfulCount === totalPdfs ? 'success' : 'default'}
            animated={isProcessing}
          />

          {dashboardState.ocrActive && (
            <ProgressBar
              label={dashboardState.ocrMessage || 'Running Tesseract.js OCR...'}
              value={dashboardState.ocrProgress}
              variant="warning"
              animated
              icon={<ScanText size={13} />}
            />
          )}
        </div>

        {aggregateMetrics && aggregateMetrics.cleanedChars > 0 && (
          <TokenCounter metrics={aggregateMetrics} />
        )}
      </div>
    </section>
  );
}
