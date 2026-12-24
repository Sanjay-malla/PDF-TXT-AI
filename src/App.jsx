import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ShieldCheck, Cpu, Layers, ScanText, Table2 } from 'lucide-react';
import Navbar from './components/Navbar.jsx';
import FileUploader from './components/FileUploader.jsx';
import FileList from './components/FileList.jsx';
import ProcessingDashboard from './components/ProcessingDashboard.jsx';
import TextPreview from './components/TextPreview.jsx';
import DownloadSection from './components/DownloadSection.jsx';
import { processPdfBatch } from './services/fileProcessor.js';
import { inspectPdfPageCount } from './services/pdfExtractor.js';
import { terminateOcrWorker } from './services/ocrService.js';
import { terminateProcessingWorker } from './workers/ocrWorker.js';
import {
  generateFileId,
  isPdfFile,
  getMemoryAdvisory,
} from './utils/fileUtils.js';

const INITIAL_DASHBOARD = {
  overallProgress: 0,
  processedPages: 0,
  totalPages: 0,
  completedCount: 0,
  failedCount: 0,
  ocrActive: false,
  ocrProgress: 0,
  ocrMessage: '',
  activeFileName: '',
  statusMessage: '',
  elapsedMs: 0,
};

const DEFAULT_OPTIONS = {
  ocrMode: 'auto',
  ocrLanguage: 'eng',
  removeHeadersFooters: true,
  removeDecorations: true,
  dehyphenate: true,
};

function getInitialTheme() {
  if (typeof window === 'undefined') return 'dark';
  try {
    const saved = localStorage.getItem('pdf-txt-theme');
    if (saved === 'light' || saved === 'dark') return saved;
    if (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) {
      return 'light';
    }
  } catch {
    // Ignore storage errors
  }
  return 'dark';
}

export default function App() {
  const [theme, setTheme] = useState(getInitialTheme);
  const [files, setFiles] = useState([]);
  const [options, setOptions] = useState(DEFAULT_OPTIONS);
  const [uploadWarning, setUploadWarning] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [dashboardState, setDashboardState] = useState(INITIAL_DASHBOARD);
  const [selectedPreviewId, setSelectedPreviewId] = useState('');

  const abortControllerRef = useRef(null);
  const timerRef = useRef(null);
  const batchStartRef = useRef(0);

  // Sync theme attribute on documentElement and persist
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem('pdf-txt-theme', theme);
    } catch {
      // Ignore storage errors
    }
  }, [theme]);

  // Cleanup workers & timers on unmount
  useEffect(() => {
    return () => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      if (timerRef.current) {
        clearInterval(timerRef.current);
      }
      terminateOcrWorker();
      terminateProcessingWorker();
    };
  }, []);

  const hasResults = useMemo(
    () => files.some((f) => f.status === 'done' && f.result),
    [files]
  );

  // Compute aggregate cleaning & token metrics across completed files
  const aggregateMetrics = useMemo(() => {
    const done = files.filter((f) => f.status === 'done' && f.result?.metrics);
    if (done.length === 0) return null;

    const originalChars = done.reduce((sum, f) => sum + f.result.metrics.originalChars, 0);
    const cleanedChars = done.reduce((sum, f) => sum + f.result.metrics.cleanedChars, 0);
    const estimatedTokens = done.reduce((sum, f) => sum + f.result.metrics.estimatedTokens, 0);
    const minTokens = done.reduce((sum, f) => sum + f.result.metrics.minTokens, 0);
    const maxTokens = done.reduce((sum, f) => sum + f.result.metrics.maxTokens, 0);
    const removedChars = Math.max(0, originalChars - cleanedChars);
    const reductionPercent = originalChars > 0 ? (removedChars / originalChars) * 100 : 0;

    return {
      originalChars,
      cleanedChars,
      removedChars,
      reductionPercent,
      estimatedTokens,
      minTokens,
      maxTokens,
    };
  }, [files]);

  const handleFilesAdded = (rawFiles) => {
    setUploadWarning('');
    const rejected = [];
    const newItems = [];

    for (const file of rawFiles) {
      if (!isPdfFile(file)) {
        rejected.push(file.name);
        continue;
      }
      const id = generateFileId();
      newItems.push({
        id,
        file,
        name: file.name,
        size: file.size,
        pageCount: 0,
        currentPage: 0,
        progress: 0,
        status: 'ready',
        statusMessage: 'Ready to convert',
        error: null,
        result: null,
        advisory: getMemoryAdvisory(file.size),
      });
    }

    if (rejected.length > 0) {
      setUploadWarning(
        `Ignored non-PDF file(s): ${rejected.join(', ')}. Please upload valid .pdf documents.`
      );
    }

    if (newItems.length === 0) return;

    setFiles((prev) => [...prev, ...newItems]);

    // Quickly inspect page counts for moderately sized PDFs without stalling large uploads
    for (const item of newItems) {
      if (item.size <= 80 * 1024 * 1024) {
        inspectPdfPageCount(item.file)
          .then((count) => {
            setFiles((prev) =>
              prev.map((f) => (f.id === item.id ? { ...f, pageCount: count } : f))
            );
          })
          .catch(() => {
            // Leave pageCount as 0; full extraction will report password/corruption clearly
          });
      }
    }
  };

  const handleRemoveFile = (id) => {
    setFiles((prev) => prev.filter((f) => f.id !== id));
    if (selectedPreviewId === id) {
      setSelectedPreviewId('');
    }
  };

  const handleClearAll = () => {
    if (isProcessing) return;
    setFiles([]);
    setDashboardState(INITIAL_DASHBOARD);
    setSelectedPreviewId('');
    setUploadWarning('');
  };

  const updateFileItem = (id, patch) => {
    setFiles((prev) =>
      prev.map((f) => (f.id === id ? { ...f, ...patch } : f))
    );
  };

  const runBatch = async (targetItems) => {
    if (targetItems.length === 0 || isProcessing) return;

    const controller = new AbortController();
    abortControllerRef.current = controller;
    batchStartRef.current = Date.now();
    setIsProcessing(true);

    setDashboardState({
      ...INITIAL_DASHBOARD,
      totalPages: targetItems.reduce((sum, f) => sum + (f.pageCount || 0), 0),
      statusMessage: `Starting conversion of ${targetItems.length} PDF${targetItems.length === 1 ? '' : 's'}...`,
    });

    timerRef.current = setInterval(() => {
      setDashboardState((prev) => ({
        ...prev,
        elapsedMs: Date.now() - batchStartRef.current,
      }));
    }, 250);

    try {
      await processPdfBatch(targetItems, options, {
        signal: controller.signal,
        onFileUpdate: (id, patch) => {
          updateFileItem(id, patch);
          if (patch.status === 'done') {
            setSelectedPreviewId((prev) => prev || id);
          }
        },
        onDashboardUpdate: (patch) => {
          setDashboardState((prev) => ({ ...prev, ...patch }));
        },
      });
    } finally {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      abortControllerRef.current = null;
      setIsProcessing(false);
      setDashboardState((prev) => ({
        ...prev,
        elapsedMs: Date.now() - batchStartRef.current,
        ocrActive: false,
      }));
    }
  };

  const handleStartProcessing = () => {
    const pending = files.filter(
      (f) => f.status === 'ready' || f.status === 'error' || f.status === 'cancelled'
    );
    const targets = pending.length > 0 ? pending : files;
    runBatch(targets);
  };

  const handleReprocessAll = () => {
    setFiles((prev) =>
      prev.map((f) => ({
        ...f,
        status: 'ready',
        progress: 0,
        currentPage: 0,
        statusMessage: 'Queued for re-extraction',
        error: null,
        result: null,
      }))
    );
    runBatch(
      files.map((f) => ({
        ...f,
        status: 'ready',
        progress: 0,
        result: null,
      }))
    );
  };

  const handleRetryFile = (id) => {
    const target = files.find((f) => f.id === id);
    if (!target) return;
    updateFileItem(id, { status: 'ready', error: null, progress: 0 });
    runBatch([target]);
  };

  const handleCancelProcessing = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
  };

  const handlePreviewFile = (id) => {
    setSelectedPreviewId(id);
    const el = document.getElementById('preview');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div id="top">
      <Navbar
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        hasFiles={files.length > 0}
        hasResults={hasResults}
      />

      <main className="container">
        <section className="hero">
          <div className="hero-badge">
            <ShieldCheck size={14} />
            <span>100% Client-Side · Zero Server Uploads · No API Keys</span>
          </div>
          <h1>
            Convert PDFs into clean,{' '}
            <span className="hero-gradient">AI-ready plain text</span>
          </h1>
          <p>
            Extract paragraphs, headings, tables, code blocks, and scanned text from PDFs
            directly in your browser. Clean out repeated headers, footers, and whitespace bloat
            before feeding documents into Codex, Claude, ChatGPT, or Gemini.
          </p>
          <div className="hero-pills">
            <span className="hero-pill">
              <Cpu size={14} /> PDF.js Web Worker
            </span>
            <span className="hero-pill">
              <ScanText size={14} /> Selective Tesseract.js OCR
            </span>
            <span className="hero-pill">
              <Table2 size={14} /> Table &amp; Code Preservation
            </span>
            <span className="hero-pill">
              <Layers size={14} /> TXT, Markdown &amp; ZIP
            </span>
          </div>
        </section>

        <FileUploader
          onFilesAdded={handleFilesAdded}
          options={options}
          onOptionsChange={setOptions}
          disabled={isProcessing}
          uploadWarning={uploadWarning}
        />

        <ProcessingDashboard
          files={files}
          isProcessing={isProcessing}
          dashboardState={dashboardState}
          aggregateMetrics={aggregateMetrics}
          onStartProcessing={handleStartProcessing}
          onCancelProcessing={handleCancelProcessing}
          onReprocessAll={handleReprocessAll}
        />

        <FileList
          files={files}
          isProcessing={isProcessing}
          selectedPreviewId={selectedPreviewId}
          onRemove={handleRemoveFile}
          onClearAll={handleClearAll}
          onPreview={handlePreviewFile}
          onRetryFile={handleRetryFile}
        />

        <TextPreview
          files={files}
          selectedId={selectedPreviewId}
          onSelectId={setSelectedPreviewId}
        />

        <DownloadSection files={files} />
      </main>

      <footer className="footer">
        <div className="container footer-inner">
          <div className="privacy-banner">
            <ShieldCheck size={16} />
            <span>
              Your documents are processed locally in your browser. They are not uploaded to an application server.
            </span>
          </div>
          <div style={{ color: 'var(--text-muted)', fontSize: '0.78rem' }}>
            Powered locally by PDF.js, Tesseract.js, and JSZip
          </div>
        </div>
      </footer>
    </div>
  );
}
