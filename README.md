# PDF-TXT-AI — AI-Ready PDF Converter

A fully client-side React + Vite web application that converts PDF documents into clean, comprehensive, AI-readable **TXT** and **Markdown** files directly inside the browser.

> **Privacy:** Your documents are processed locally in your browser. They are not uploaded to an application server.

## Features

- **100% Local Processing** — Powered by `pdfjs-dist` (local Web Worker), `tesseract.js` (OCR), and `jszip`. No backend, database, login, API keys, or external document uploads.
- **Multi-PDF Drag & Drop Upload** — Upload multiple PDFs simultaneously with individual sizes, page counts, status indicators, remove buttons, clear-all, and graceful memory advisories for large files.
- **Structured Extraction Pipeline**
  - **Normal text**: Headings, paragraphs, lists, page numbers, and multi-column reading order.
  - **Tables**: Spatial column alignment detection formatted as clean plain-text tables and Markdown pipe tables.
  - **Code blocks**: Monospace and syntax-aware detection preserving exact indentation, brackets, operators, keywords, and line breaks.
  - **Images & scanned pages**: Selective Tesseract.js OCR (auto-triggered only on scanned pages or significant embedded visuals) with honest placeholders when visual content cannot be reliably converted to text.
- **AI-Optimized Text Cleaning (Web Worker)** — Removes repeated headers/footers, decorative lines, shadow duplicates, redundant blank lines, and safe hyphenated line-wraps without summarizing or stripping meaningful content.
- **Token Estimation** — Character-class aware estimate (range + removed formatting overhead percentage) clearly labeled as approximate.
- **Interactive Preview** — Document selector, TXT/Markdown toggle, live search with match highlighting & navigation, copy all / copy page, lazy pagination for large documents, and on-demand side-by-side **Original PDF Page Comparison**.
- **Output Options** — Download individual `.txt` / `.md`, combined `.txt` / `.md`, or `.zip` archives of all converted files.
- **Dark / Light Theme** — Responsive layout with persisted theme preference.

## Running Locally

```bash
cd ai-pdf-converter
npm install
npm run dev
```

Build for production:

```bash
npm run build
npm run preview
```

## Notes on OCR & Offline Usage

- Pure digital PDFs (text, tables, code) work **completely offline** using the locally bundled PDF.js worker.
- Tesseract.js downloads its WASM language pack (e.g., `eng`) on first OCR run and caches it locally in the browser for subsequent runs. If you are offline without a cached language pack, switch **OCR Mode** to **Skip OCR**.
- Very large PDFs are processed page-by-page with immediate canvas memory release, though practical limits still depend on your device RAM and PDF complexity.
