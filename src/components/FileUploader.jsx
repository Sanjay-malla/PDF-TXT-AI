import React, { useRef, useState } from 'react';
import { UploadCloud, SlidersHorizontal, AlertTriangle } from 'lucide-react';

export default function FileUploader({
  onFilesAdded,
  options,
  onOptionsChange,
  disabled = false,
  uploadWarning = '',
}) {
  const inputRef = useRef(null);
  const [isDragging, setIsDragging] = useState(false);

  const handleDragOver = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!disabled) setIsDragging(true);
  };

  const handleDragLeave = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.currentTarget.contains(e.relatedTarget)) return;
    setIsDragging(false);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    if (disabled) return;
    const files = Array.from(e.dataTransfer?.files || []);
    if (files.length > 0) {
      onFilesAdded(files);
    }
  };

  const handleFileChange = (e) => {
    const files = Array.from(e.target.files || []);
    if (files.length > 0) {
      onFilesAdded(files);
    }
    // Reset input so the same file can be re-selected if needed
    e.target.value = '';
  };

  const triggerPicker = () => {
    if (!disabled) inputRef.current?.click();
  };

  return (
    <section id="upload" className="section">
      <div className="section-card">
        <div
          className={`dropzone ${isDragging ? 'dragging' : ''}`}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          onClick={triggerPicker}
          role="button"
          tabIndex={0}
          aria-label="Upload PDF files"
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              triggerPicker();
            }
          }}
        >
          <input
            ref={inputRef}
            type="file"
            accept=".pdf,application/pdf"
            multiple
            className="hidden-input"
            onChange={handleFileChange}
            disabled={disabled}
          />
          <div className="dropzone-icon">
            <UploadCloud size={26} />
          </div>
          <h3>Drop one or multiple PDF files here</h3>
          <p>
            Supports normal text PDFs, scanned documents, code listings, tables, and image-heavy reports.
          </p>
          <button
            type="button"
            className="btn btn-primary"
            onClick={(e) => {
              e.stopPropagation();
              triggerPicker();
            }}
            disabled={disabled}
          >
            Select PDF Files
          </button>
          <div className="dropzone-meta">
            No server uploads · No arbitrary file-size cap (limited only by available browser memory)
          </div>
        </div>

        {uploadWarning && (
          <div className="inline-alert warning" role="alert">
            <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>{uploadWarning}</span>
          </div>
        )}

        <div className="options-grid">
          <div className="option-field">
            <label htmlFor="ocr-mode">
              <SlidersHorizontal size={11} style={{ marginRight: 4, verticalAlign: 'middle' }} />
              OCR Mode (Tesseract.js)
            </label>
            <select
              id="ocr-mode"
              className="select-control"
              value={options.ocrMode}
              onChange={(e) => onOptionsChange({ ...options, ocrMode: e.target.value })}
              disabled={disabled}
            >
              <option value="auto">Auto (Scanned pages &amp; embedded visuals)</option>
              <option value="force">Force OCR on all pages</option>
              <option value="skip">Skip OCR (Fastest, digital text only)</option>
            </select>
          </div>

          <div className="option-field">
            <label htmlFor="ocr-lang">OCR Language</label>
            <select
              id="ocr-lang"
              className="select-control"
              value={options.ocrLanguage}
              onChange={(e) => onOptionsChange({ ...options, ocrLanguage: e.target.value })}
              disabled={disabled || options.ocrMode === 'skip'}
            >
              <option value="eng">English (eng)</option>
              <option value="eng+spa">English + Spanish</option>
              <option value="eng+fra">English + French</option>
              <option value="eng+deu">English + German</option>
              <option value="eng+hin">English + Hindi</option>
            </select>
          </div>
        </div>

        <div className="toggle-list">
          <label className="checkbox-pill">
            <input
              type="checkbox"
              checked={options.removeHeadersFooters}
              onChange={(e) =>
                onOptionsChange({ ...options, removeHeadersFooters: e.target.checked })
              }
              disabled={disabled}
            />
            <span>Remove repeated headers &amp; footers</span>
          </label>

          <label className="checkbox-pill">
            <input
              type="checkbox"
              checked={options.removeDecorations}
              onChange={(e) =>
                onOptionsChange({ ...options, removeDecorations: e.target.checked })
              }
              disabled={disabled}
            />
            <span>Remove repeated page decorations</span>
          </label>

          <label className="checkbox-pill">
            <input
              type="checkbox"
              checked={options.dehyphenate}
              onChange={(e) =>
                onOptionsChange({ ...options, dehyphenate: e.target.checked })
              }
              disabled={disabled}
            />
            <span>Join hyphenated line-wraps in prose</span>
          </label>
        </div>
      </div>
    </section>
  );
}
