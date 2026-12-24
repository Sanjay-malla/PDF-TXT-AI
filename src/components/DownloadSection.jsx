import React, { useState } from 'react';
import { Download, Archive, FileText, FileCode2, Loader2 } from 'lucide-react';
import {
  downloadTextFile,
  downloadZipArchive,
  sanitizeOutputName,
} from '../utils/fileUtils.js';
import { combineDocuments } from '../services/textCleaner.js';
import { formatNumber } from '../utils/formatUtils.js';

export default function DownloadSection({ files }) {
  const [zippingFormat, setZippingFormat] = useState(null);
  const completed = files.filter((f) => f.status === 'done' && f.result);

  if (completed.length === 0) return null;

  const handleDownloadCombined = (ext) => {
    const content = combineDocuments(
      completed.map((f) => f.result),
      ext
    );
    const mime =
      ext === 'md' ? 'text/markdown;charset=utf-8' : 'text/plain;charset=utf-8';
    const filename =
      completed.length === 1
        ? sanitizeOutputName(completed[0].name, ext)
        : `combined-ai-documents.${ext}`;
    downloadTextFile(content, filename, mime);
  };

  const handleDownloadZip = async (ext) => {
    setZippingFormat(ext);
    try {
      const entries = completed.map((f) => ({
        name: sanitizeOutputName(f.name, ext),
        content: ext === 'md' ? f.result.markdownText : f.result.plainText,
      }));
      const zipName = ext === 'md' ? 'ai-ready-markdown.zip' : 'ai-ready-txt.zip';
      await downloadZipArchive(entries, zipName);
    } finally {
      setZippingFormat(null);
    }
  };

  return (
    <section id="download" className="section">
      <div className="section-card">
        <div className="section-header">
          <div>
            <h2 className="section-title">
              <Download size={18} />
              <span>Download Output</span>
            </h2>
            <p className="section-subtitle">
              Ready to paste or attach directly into OpenAI Codex, Claude, ChatGPT, or Gemini.
            </p>
          </div>
        </div>

        <div className="download-grid">
          <div className="download-tile">
            <div>
              <h4>Combined TXT File</h4>
              <p>
                All {completed.length} converted PDF{completed.length === 1 ? '' : 's'} merged into one clean plain-text file with clear document &amp; page boundaries.
              </p>
            </div>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => handleDownloadCombined('txt')}
            >
              <FileText size={15} />
              <span>Download TXT</span>
            </button>
          </div>

          <div className="download-tile">
            <div>
              <h4>ZIP of Individual TXTs</h4>
              <p>
                Each PDF saved as its own cleaned <code>.txt</code> file bundled into a single compressed archive using JSZip.
              </p>
            </div>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => handleDownloadZip('txt')}
              disabled={zippingFormat !== null}
            >
              {zippingFormat === 'txt' ? (
                <Loader2 size={15} className="spin" />
              ) : (
                <Archive size={15} />
              )}
              <span>{zippingFormat === 'txt' ? 'Creating ZIP...' : 'Download TXT ZIP'}</span>
            </button>
          </div>

          <div className="download-tile">
            <div>
              <h4>Combined Markdown (.md)</h4>
              <p>
                Preserves detected headings (<code>#</code>), GFM pipe tables, and fenced code blocks for AI coding assistants.
              </p>
            </div>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => handleDownloadCombined('md')}
            >
              <FileCode2 size={15} />
              <span>Download Markdown</span>
            </button>
          </div>

          <div className="download-tile">
            <div>
              <h4>ZIP of Individual Markdown</h4>
              <p>
                Separate structured <code>.md</code> files for each uploaded PDF packaged into a single ZIP archive.
              </p>
            </div>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => handleDownloadZip('md')}
              disabled={zippingFormat !== null}
            >
              {zippingFormat === 'md' ? (
                <Loader2 size={15} className="spin" />
              ) : (
                <Archive size={15} />
              )}
              <span>{zippingFormat === 'md' ? 'Creating ZIP...' : 'Download MD ZIP'}</span>
            </button>
          </div>
        </div>

        <div className="individual-downloads">
          <h4>Individual Document Downloads</h4>
          {completed.map((item) => (
            <div key={item.id} className="individual-row">
              <div style={{ minWidth: 0, flex: 1 }}>
                <strong style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {item.name}
                </strong>
                <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                  {item.pageCount} {item.pageCount === 1 ? 'page' : 'pages'} ·{' '}
                  {formatNumber(item.result.metrics.cleanedChars)} chars · ~
                  {formatNumber(item.result.metrics.estimatedTokens)} tokens (est.)
                </span>
              </div>

              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() =>
                    downloadTextFile(
                      item.result.plainText,
                      sanitizeOutputName(item.name, 'txt'),
                      'text/plain;charset=utf-8'
                    )
                  }
                >
                  <Download size={13} />
                  <span>.txt</span>
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() =>
                    downloadTextFile(
                      item.result.markdownText,
                      sanitizeOutputName(item.name, 'md'),
                      'text/markdown;charset=utf-8'
                    )
                  }
                >
                  <Download size={13} />
                  <span>.md</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
