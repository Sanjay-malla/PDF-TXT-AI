import React from 'react';
import {
  FileText,
  Trash2,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Download,
  Eye,
  AlertTriangle,
  ScanText,
  RotateCcw,
} from 'lucide-react';
import ProgressBar from './ProgressBar.jsx';
import { formatFileSize, sanitizeOutputName, downloadTextFile } from '../utils/fileUtils.js';
import { formatNumber } from '../utils/formatUtils.js';

function getStatusBadge(status) {
  switch (status) {
    case 'done':
      return { cls: 'status-done', label: 'Done', icon: <CheckCircle2 size={12} /> };
    case 'processing':
      return { cls: 'status-processing', label: 'Extracting', icon: <Loader2 size={12} className="spin" /> };
    case 'ocr':
      return { cls: 'status-ocr', label: 'OCR Running', icon: <ScanText size={12} /> };
    case 'cleaning':
      return { cls: 'status-cleaning', label: 'Optimizing', icon: <Loader2 size={12} className="spin" /> };
    case 'error':
      return { cls: 'status-error', label: 'Failed', icon: <AlertCircle size={12} /> };
    case 'cancelled':
      return { cls: 'status-cancelled', label: 'Cancelled', icon: <AlertTriangle size={12} /> };
    default:
      return { cls: 'status-ready', label: 'Ready', icon: null };
  }
}

export default function FileList({
  files,
  isProcessing,
  selectedPreviewId,
  onRemove,
  onClearAll,
  onPreview,
  onRetryFile,
}) {
  if (!files || files.length === 0) return null;

  return (
    <section className="section">
      <div className="section-card">
        <div className="section-header">
          <div>
            <h2 className="section-title">Uploaded Documents ({files.length})</h2>
            <p className="section-subtitle">
              Each file is parsed page-by-page inside your browser without uploading to any server.
            </p>
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onClearAll}
            disabled={isProcessing}
          >
            <Trash2 size={14} />
            <span>Clear All</span>
          </button>
        </div>

        <div className="file-list">
          {files.map((item) => {
            const badge = getStatusBadge(item.status);
            const isActive = item.status === 'processing' || item.status === 'ocr' || item.status === 'cleaning';
            const isDone = item.status === 'done' && item.result;

            return (
              <div
                key={item.id}
                className={`file-card ${selectedPreviewId === item.id ? 'active' : ''}`}
              >
                <div className="file-card-top">
                  <div className="file-info">
                    <div
                      className={`file-icon ${item.status === 'done' ? 'done' : item.status === 'error' ? 'error' : ''}`}
                    >
                      <FileText size={18} />
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div className="file-name" title={item.name}>
                        {item.name}
                      </div>
                      <div className="file-meta">
                        <span>{formatFileSize(item.size)}</span>
                        {item.pageCount > 0 && <span>{item.pageCount} {item.pageCount === 1 ? 'page' : 'pages'}</span>}
                        {isDone && (
                          <>
                            <span>{formatNumber(item.result.metrics.cleanedChars)} chars</span>
                            <span>~{formatNumber(item.result.metrics.estimatedTokens)} tokens</span>
                            {item.result.stats.ocrPagesCount > 0 && (
                              <span>{item.result.stats.ocrPagesCount} OCR pg</span>
                            )}
                            {item.result.stats.tableCount > 0 && (
                              <span>{item.result.stats.tableCount} tbl</span>
                            )}
                            {item.result.stats.codeBlockCount > 0 && (
                              <span>{item.result.stats.codeBlockCount} code</span>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="file-actions">
                    <span className={`status-badge ${badge.cls}`}>
                      {badge.icon}
                      {badge.label}
                    </span>

                    {isDone && (
                      <>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() => onPreview(item.id)}
                          title="Preview extracted text"
                        >
                          <Eye size={13} />
                          <span>Preview</span>
                        </button>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() =>
                            downloadTextFile(
                              item.result.plainText,
                              sanitizeOutputName(item.name, 'txt')
                            )
                          }
                          title="Download TXT file"
                        >
                          <Download size={13} />
                          <span>TXT</span>
                        </button>
                      </>
                    )}

                    {(item.status === 'error' || item.status === 'cancelled') && !isProcessing && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => onRetryFile(item.id)}
                        title="Retry converting this file"
                      >
                        <RotateCcw size={13} />
                        <span>Retry</span>
                      </button>
                    )}

                    <button
                      type="button"
                      className="icon-btn"
                      onClick={() => onRemove(item.id)}
                      disabled={isActive}
                      aria-label={`Remove ${item.name}`}
                      title={`Remove ${item.name}`}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>

                {item.advisory && item.status !== 'done' && (
                  <div className="inline-alert warning" style={{ marginTop: 0 }}>
                    <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 2 }} />
                    <span>{item.advisory.message}</span>
                  </div>
                )}

                {(isActive || item.status === 'done') && (
                  <ProgressBar
                    label={item.statusMessage}
                    value={item.progress}
                    variant={item.status === 'done' ? 'success' : 'default'}
                    animated={isActive}
                  />
                )}

                {item.error && (
                  <div className="inline-alert danger" style={{ marginTop: 0 }} role="alert">
                    <AlertCircle size={15} style={{ flexShrink: 0, marginTop: 1 }} />
                    <span>{item.error}</span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
