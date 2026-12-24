import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  Copy,
  Check,
  Columns2,
  ChevronLeft,
  ChevronRight,
  Eye,
  Loader2,
  X,
} from 'lucide-react';
import { copyToClipboard } from '../utils/fileUtils.js';
import { escapeRegExp, formatNumber } from '../utils/formatUtils.js';
import { renderPdfPagePreview } from '../services/pdfExtractor.js';
import { combineDocuments } from '../services/textCleaner.js';

const INITIAL_VISIBLE_PAGES = 12;
const PAGE_CHUNK_SIZE = 15;

/**
 * Renders text with case-insensitive highlighted matches for the search query.
 */
function HighlightedText({ text, query, activeGlobalIndex, pageMatchOffset }) {
  if (!query) return text;
  const regex = new RegExp(`(${escapeRegExp(query)})`, 'gi');
  const parts = text.split(regex);
  let localMatchCounter = 0;

  return parts.map((part, idx) => {
    if (part.toLowerCase() === query.toLowerCase()) {
      const globalIdx = pageMatchOffset + localMatchCounter;
      localMatchCounter += 1;
      const isCurrent = globalIdx === activeGlobalIndex;
      return (
        <mark
          key={idx}
          className={`search-hit ${isCurrent ? 'current' : ''}`}
          data-match-idx={globalIdx}
        >
          {part}
        </mark>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

export default function TextPreview({ files, selectedId, onSelectId }) {
  const completedFiles = useMemo(
    () => files.filter((f) => f.status === 'done' && f.result),
    [files]
  );

  const [format, setFormat] = useState('txt'); // 'txt' | 'md'
  const [searchQuery, setSearchQuery] = useState('');
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);
  const [visibleLimit, setVisibleLimit] = useState(INITIAL_VISIBLE_PAGES);
  const [copiedAll, setCopiedAll] = useState(false);
  const [copiedPageKey, setCopiedPageKey] = useState('');

  // Side-by-side original PDF comparison state
  const [compareOpen, setCompareOpen] = useState(false);
  const [comparePage, setComparePage] = useState(1);
  const [compareLoading, setCompareLoading] = useState(false);
  const [compareError, setCompareError] = useState('');
  const canvasRef = useRef(null);
  const scrollPaneRef = useRef(null);

  // Resolve active file item or combined view
  const effectiveSelectedId = useMemo(() => {
    if (selectedId === '__combined__' && completedFiles.length > 1) return '__combined__';
    if (completedFiles.some((f) => f.id === selectedId)) return selectedId;
    return completedFiles[0]?.id || '';
  }, [completedFiles, selectedId]);

  const activeFileItem = useMemo(
    () => completedFiles.find((f) => f.id === effectiveSelectedId) || null,
    [completedFiles, effectiveSelectedId]
  );

  // Reset pagination & compare page when document changes
  useEffect(() => {
    setVisibleLimit(INITIAL_VISIBLE_PAGES);
    setComparePage(1);
    setActiveMatchIdx(0);
    setCompareError('');
  }, [effectiveSelectedId]);

  // Build normalized page sections for preview
  const sections = useMemo(() => {
    if (effectiveSelectedId === '__combined__') {
      const list = [];
      for (const item of completedFiles) {
        for (const p of item.result.pages) {
          list.push({
            key: `${item.id}-p${p.pageNumber}`,
            docName: item.name,
            fileId: item.id,
            pageNumber: p.pageNumber,
            text: format === 'md' ? p.markdownText : p.plainText,
            ocrUsed: p.ocrUsed,
            ocrConfidence: p.ocrConfidence,
            tableCount: p.tableCount,
            codeBlockCount: p.codeBlockCount,
            imageCount: p.imageCount,
          });
        }
      }
      return list;
    }

    if (!activeFileItem) return [];
    return activeFileItem.result.pages.map((p) => ({
      key: `${activeFileItem.id}-p${p.pageNumber}`,
      docName: activeFileItem.name,
      fileId: activeFileItem.id,
      pageNumber: p.pageNumber,
      text: format === 'md' ? p.markdownText : p.plainText,
      ocrUsed: p.ocrUsed,
      ocrConfidence: p.ocrConfidence,
      tableCount: p.tableCount,
      codeBlockCount: p.codeBlockCount,
      imageCount: p.imageCount,
    }));
  }, [effectiveSelectedId, completedFiles, activeFileItem, format]);

  const fullTextForCopy = useMemo(() => {
    if (effectiveSelectedId === '__combined__') {
      return combineDocuments(
        completedFiles.map((f) => f.result),
        format
      );
    }
    if (!activeFileItem) return '';
    return format === 'md'
      ? activeFileItem.result.markdownText
      : activeFileItem.result.plainText;
  }, [effectiveSelectedId, completedFiles, activeFileItem, format]);

  // Precompute search match counts and offsets per section
  const searchMeta = useMemo(() => {
    const q = searchQuery.trim();
    if (!q) {
      return { totalMatches: 0, offsets: [], matchingSectionIndices: [] };
    }
    const regex = new RegExp(escapeRegExp(q), 'gi');
    const offsets = [];
    const matchingSectionIndices = [];
    let running = 0;

    sections.forEach((sec, idx) => {
      offsets.push(running);
      const matches = sec.text.match(regex);
      if (matches && matches.length > 0) {
        matchingSectionIndices.push({ idx, start: running, count: matches.length });
        running += matches.length;
      }
    });

    return { totalMatches: running, offsets, matchingSectionIndices };
  }, [sections, searchQuery]);

  // Reset active match when query changes
  useEffect(() => {
    setActiveMatchIdx(0);
  }, [searchQuery]);

  // Jump viewport to the currently active search hit
  useEffect(() => {
    if (!searchQuery.trim() || searchMeta.totalMatches === 0) return;

    const owner = searchMeta.matchingSectionIndices.find(
      (m) => activeMatchIdx >= m.start && activeMatchIdx < m.start + m.count
    );
    if (owner && owner.idx >= visibleLimit) {
      setVisibleLimit(owner.idx + 5);
    }

    const raf = requestAnimationFrame(() => {
      const container = scrollPaneRef.current;
      if (!container) return;
      const el = container.querySelector(`[data-match-idx="${activeMatchIdx}"]`);
      if (el && typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    });

    return () => cancelAnimationFrame(raf);
  }, [activeMatchIdx, searchQuery, searchMeta, visibleLimit]);

  // Render original PDF page on-demand when side-by-side comparison is active
  useEffect(() => {
    if (!compareOpen || !activeFileItem || !canvasRef.current) return;
    let cancelled = false;

    const drawPage = async () => {
      setCompareLoading(true);
      setCompareError('');
      try {
        await renderPdfPagePreview(activeFileItem.file, comparePage, canvasRef.current, 680);
      } catch (err) {
        if (!cancelled) {
          setCompareError(err?.message || 'Could not render original PDF page preview.');
        }
      } finally {
        if (!cancelled) {
          setCompareLoading(false);
        }
      }
    };

    drawPage();
    return () => {
      cancelled = true;
    };
  }, [compareOpen, activeFileItem, comparePage]);

  if (completedFiles.length === 0) return null;

  const canCompare = Boolean(activeFileItem) && effectiveSelectedId !== '__combined__';
  const visibleSections = sections.slice(0, visibleLimit);
  const remainingCount = Math.max(0, sections.length - visibleSections.length);

  const handleCopyAll = async () => {
    const ok = await copyToClipboard(fullTextForCopy);
    if (ok) {
      setCopiedAll(true);
      setTimeout(() => setCopiedAll(false), 1800);
    }
  };

  const handleCopySection = async (sec) => {
    const header =
      format === 'md'
        ? `## Page ${sec.pageNumber}\n\n`
        : `--- PAGE ${sec.pageNumber} ---\n`;
    const ok = await copyToClipboard(`${header}${sec.text}`);
    if (ok) {
      setCopiedPageKey(sec.key);
      setTimeout(() => setCopiedPageKey(''), 1600);
    }
  };

  const handleStepMatch = (delta) => {
    if (searchMeta.totalMatches === 0) return;
    setActiveMatchIdx((prev) => (prev + delta + searchMeta.totalMatches) % searchMeta.totalMatches);
  };

  const openPageCompare = (pageNum) => {
    if (!canCompare) return;
    setComparePage(pageNum);
    setCompareOpen(true);
  };

  return (
    <section id="preview" className="section">
      <div className="section-card">
        <div className="section-header">
          <div>
            <h2 className="section-title">
              <Eye size={18} />
              <span>Extraction Preview</span>
            </h2>
            <p className="section-subtitle">
              Search extracted text, copy individual pages, or compare against original PDF pages on-demand.
            </p>
          </div>

          <div className="preview-controls">
            <select
              className="select-control"
              value={effectiveSelectedId}
              onChange={(e) => onSelectId(e.target.value)}
              aria-label="Select document to preview"
              style={{ maxWidth: 240 }}
            >
              {completedFiles.length > 1 && (
                <option value="__combined__">Combined Output ({completedFiles.length} PDFs)</option>
              )}
              {completedFiles.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>

            <div className="segmented" role="tablist" aria-label="Preview output format">
              <button
                type="button"
                className={format === 'txt' ? 'active' : ''}
                onClick={() => setFormat('txt')}
              >
                TXT
              </button>
              <button
                type="button"
                className={format === 'md' ? 'active' : ''}
                onClick={() => setFormat('md')}
              >
                Markdown
              </button>
            </div>

            {canCompare && (
              <button
                type="button"
                className={`btn btn-sm ${compareOpen ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setCompareOpen((v) => !v)}
              >
                <Columns2 size={14} />
                <span>{compareOpen ? 'Hide Original' : 'Compare PDF'}</span>
              </button>
            )}

            <button type="button" className="btn btn-primary btn-sm" onClick={handleCopyAll}>
              {copiedAll ? <Check size={14} /> : <Copy size={14} />}
              <span>{copiedAll ? 'Copied!' : 'Copy All'}</span>
            </button>
          </div>
        </div>

        <div className="preview-toolbar">
          <div className="search-bar">
            <Search size={14} color="var(--text-muted)" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search extracted text..."
              aria-label="Search extracted content"
            />
            {searchQuery && (
              <>
                <span className="search-count">
                  {searchMeta.totalMatches > 0
                    ? `${activeMatchIdx + 1}/${searchMeta.totalMatches}`
                    : '0'}
                </span>
                <button
                  type="button"
                  className="btn-ghost"
                  style={{ padding: 2, border: 'none', background: 'transparent' }}
                  onClick={() => handleStepMatch(-1)}
                  disabled={searchMeta.totalMatches === 0}
                  title="Previous match"
                >
                  <ChevronLeft size={14} />
                </button>
                <button
                  type="button"
                  className="btn-ghost"
                  style={{ padding: 2, border: 'none', background: 'transparent' }}
                  onClick={() => handleStepMatch(1)}
                  disabled={searchMeta.totalMatches === 0}
                  title="Next match"
                >
                  <ChevronRight size={14} />
                </button>
                <button
                  type="button"
                  className="btn-ghost"
                  style={{ padding: 2, border: 'none', background: 'transparent' }}
                  onClick={() => setSearchQuery('')}
                  title="Clear search"
                >
                  <X size={13} />
                </button>
              </>
            )}
          </div>

          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
            Showing {visibleSections.length} of {sections.length} page sections ·{' '}
            {formatNumber(fullTextForCopy.length)} chars
          </div>
        </div>

        <div className={`preview-split ${compareOpen && canCompare ? 'with-compare' : ''}`}>
          <div className="preview-pane">
            <div className="preview-pane-head">
              <span>
                {format === 'md' ? 'Markdown Preview' : 'AI-Ready Plain Text'}
                {activeFileItem ? ` — ${activeFileItem.name}` : ' — Combined'}
              </span>
              <span>{sections.length} {sections.length === 1 ? 'page' : 'pages'}</span>
            </div>

            <div className="preview-scroll" ref={scrollPaneRef}>
              {visibleSections.map((sec, idx) => (
                <div key={sec.key} className="page-section">
                  <div className="page-section-head">
                    <div className="page-badges">
                      {effectiveSelectedId === '__combined__' && (
                        <span style={{ color: 'var(--text-secondary)', fontWeight: 600 }}>
                          {sec.docName}
                        </span>
                      )}
                      <span className="page-badge">PAGE {sec.pageNumber}</span>
                      {sec.ocrUsed && (
                        <span className="mini-tag">
                          OCR{sec.ocrConfidence !== null ? ` ${sec.ocrConfidence}%` : ''}
                        </span>
                      )}
                      {sec.tableCount > 0 && (
                        <span className="mini-tag table">
                          {sec.tableCount} {sec.tableCount === 1 ? 'table' : 'tables'}
                        </span>
                      )}
                      {sec.codeBlockCount > 0 && (
                        <span className="mini-tag code">
                          {sec.codeBlockCount} code
                        </span>
                      )}
                    </div>

                    <div style={{ display: 'flex', gap: 6 }}>
                      {canCompare && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          style={{ height: 26, padding: '0 8px', fontSize: '0.73rem' }}
                          onClick={() => openPageCompare(sec.pageNumber)}
                        >
                          <Columns2 size={12} />
                          <span>Original</span>
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ height: 26, padding: '0 8px', fontSize: '0.73rem' }}
                        onClick={() => handleCopySection(sec)}
                      >
                        {copiedPageKey === sec.key ? <Check size={12} /> : <Copy size={12} />}
                        <span>{copiedPageKey === sec.key ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>
                  </div>
                  <pre className="page-section-body">
                    <HighlightedText
                      text={sec.text}
                      query={searchQuery.trim()}
                      activeGlobalIndex={activeMatchIdx}
                      pageMatchOffset={searchMeta.offsets[idx] || 0}
                    />
                  </pre>
                </div>
              ))}

              {remainingCount > 0 && (
                <div className="lazy-load-bar">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setVisibleLimit((prev) => prev + PAGE_CHUNK_SIZE)}
                  >
                    Load Next {Math.min(PAGE_CHUNK_SIZE, remainingCount)} Pages
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setVisibleLimit(sections.length)}
                  >
                    Show All ({remainingCount} remaining)
                  </button>
                </div>
              )}
            </div>
          </div>

          {compareOpen && canCompare && (
            <div className="preview-pane">
              <div className="preview-pane-head">
                <span>Original PDF — Page {comparePage} of {activeFileItem.pageCount}</span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ height: 26, minWidth: 26, padding: '0 6px' }}
                    onClick={() => setComparePage((p) => Math.max(1, p - 1))}
                    disabled={comparePage <= 1 || compareLoading}
                    aria-label="Previous PDF page"
                  >
                    <ChevronLeft size={14} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ height: 26, minWidth: 26, padding: '0 6px' }}
                    onClick={() => setComparePage((p) => Math.min(activeFileItem.pageCount, p + 1))}
                    disabled={comparePage >= activeFileItem.pageCount || compareLoading}
                    aria-label="Next PDF page"
                  >
                    <ChevronRight size={14} />
                  </button>
                </div>
              </div>

              <div className="pdf-canvas-wrap">
                {compareError ? (
                  <div className="inline-alert danger" style={{ marginTop: 12 }}>
                    <span>{compareError}</span>
                  </div>
                ) : (
                  <div style={{ position: 'relative', width: '100%', textAlign: 'center' }}>
                    {compareLoading && (
                      <div
                        style={{
                          padding: 20,
                          color: 'var(--text-secondary)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: 8,
                          fontSize: '0.84rem',
                        }}
                      >
                        <Loader2 size={15} className="spin" />
                        <span>Rendering page {comparePage}...</span>
                      </div>
                    )}
                    <canvas
                      ref={canvasRef}
                      style={{ display: compareLoading ? 'none' : 'inline-block' }}
                    />
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
