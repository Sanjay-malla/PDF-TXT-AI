/**
 * AI-Optimized Text Cleaner
 *
 * Removes formatting noise (repeated headers/footers, decorative lines,
 * redundant blank lines, duplicate OCR/shadow lines) WITHOUT summarizing or
 * losing meaningful content. Strictly preserves code indentation and tables.
 */

const DECORATION_REGEX = /^[\s\-_=*~•·.▪▸►│┃─═┼+|\\/#]{4,}$/;
const PAGE_NUM_REGEX = /^(?:page\s*)?(\d+)(?:\s*(?:of|\/)\s*\d+)?$/i;

/**
 * Normalizes a line for cross-page header/footer comparison by stripping
 * variable numbers (like page numbers or dates) and collapsing whitespace.
 */
function normalizeHeaderFooterKey(line) {
  return line
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/\d+/g, '#')
    .toLowerCase();
}

/**
 * Checks whether a line looks like a standalone page number marker.
 */
function isStandalonePageNumber(line, pageNumber) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > 24) return false;
  const match = trimmed.match(PAGE_NUM_REGEX);
  if (!match) return false;
  const parsed = Number.parseInt(match[1], 10);
  // Confidently match either the exact page index or Roman/short page header pattern
  return parsed === pageNumber || /^page\s+\d+\s*(?:of|\/)\s*\d+$/i.test(trimmed);
}

/**
 * Detects repeated headers and footers across a multi-page document.
 * Only triggers with >= 3 pages and >= 55% frequency so legitimate repeated
 * headings or short docs are never mistakenly stripped.
 */
export function detectRepeatedHeadersFooters(pages) {
  const repeatedHeaders = new Set();
  const repeatedFooters = new Set();

  if (!Array.isArray(pages) || pages.length < 3) {
    return { repeatedHeaders, repeatedFooters };
  }

  const headerCounts = new Map();
  const footerCounts = new Map();

  for (const page of pages) {
    const blocks = page.blocks || [];
    const textLines = blocks
      .filter((b) => b.type === 'text')
      .map((b) => (b.plain || '').trim())
      .filter((t) => t.length > 0 && !DECORATION_REGEX.test(t));

    if (textLines.length === 0) continue;

    // Only inspect the outermost single-line edge block (topmost & bottommost)
    // to avoid ever misclassifying body paragraphs on short pages.
    const topCandidate = textLines[0];
    const bottomCandidate = textLines.length > 1 ? textLines[textLines.length - 1] : '';

    if (topCandidate && !topCandidate.includes('\n') && topCandidate.length <= 95) {
      const key = normalizeHeaderFooterKey(topCandidate);
      if (key.length >= 2) {
        headerCounts.set(key, (headerCounts.get(key) || 0) + 1);
      }
    }

    if (bottomCandidate && !bottomCandidate.includes('\n') && bottomCandidate.length <= 95) {
      const key = normalizeHeaderFooterKey(bottomCandidate);
      if (key.length >= 2) {
        footerCounts.set(key, (footerCounts.get(key) || 0) + 1);
      }
    }
  }

  const threshold = Math.max(3, Math.ceil(pages.length * 0.55));

  for (const [key, count] of headerCounts.entries()) {
    if (count >= threshold) {
      repeatedHeaders.add(key);
    }
  }

  for (const [key, count] of footerCounts.entries()) {
    if (count >= threshold) {
      repeatedFooters.add(key);
    }
  }

  return { repeatedHeaders, repeatedFooters };
}

/**
 * Normalizes prose whitespace while leaving indentation untouched for code/tables.
 */
function normalizeProseText(text) {
  return text
    .replace(/\u00a0/g, ' ')
    .replace(/[\u200b-\u200d\ufeff]/g, '') // zero-width junk
    .replace(/[ \t]+/g, ' ')
    .replace(/[ \t]+$/gm, '')
    .trim();
}

/**
 * Repairs hyphenated line breaks in plain prose (e.g., "implemen-\ntation").
 */
function dehyphenateProse(text) {
  return text.replace(/([a-z]{2,})-\n([a-z]{2,})/g, '$1$2');
}

/**
 * Cleans code block content conservatively: only strips trailing spaces on lines
 * and removes leading/trailing completely empty lines around the block.
 */
function cleanCodeBlock(text) {
  const lines = text.replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ').split('\n');
  const trimmedLines = lines.map((l) => l.replace(/[ \t]+$/g, ''));

  while (trimmedLines.length > 0 && trimmedLines[0] === '') trimmedLines.shift();
  while (trimmedLines.length > 0 && trimmedLines[trimmedLines.length - 1] === '') trimmedLines.pop();

  return trimmedLines.join('\n');
}

/**
 * Removes duplicate consecutive lines inside a prose block.
 */
function dedupeConsecutiveLines(text) {
  const lines = text.split('\n');
  const out = [];
  let prevNorm = '';

  for (const line of lines) {
    const norm = line.trim().replace(/\s+/g, ' ');
    if (norm.length > 0 && norm === prevNorm && norm.length >= 6) {
      continue;
    }
    out.push(line);
    if (norm.length > 0) prevNorm = norm;
  }

  return out.join('\n');
}

/**
 * Collapses excessive blank lines (3+ newlines -> 2 newlines) outside fenced code.
 */
function collapseBlankLines(text) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const result = [];
  let inFence = false;
  let emptyRun = 0;

  for (const line of lines) {
    if (/^```/.test(line.trim())) {
      inFence = !inFence;
      emptyRun = 0;
      result.push(line);
      continue;
    }

    if (inFence) {
      result.push(line);
      continue;
    }

    if (line.trim() === '') {
      emptyRun += 1;
      if (emptyRun <= 1) {
        result.push('');
      }
    } else {
      emptyRun = 0;
      result.push(line);
    }
  }

  return result.join('\n').trim();
}

/**
 * Removes OCR lines that strongly duplicate text already extracted from the
 * PDF's native digital text layer.
 */
export function deduplicateOcrText(ocrText, existingText) {
  if (!ocrText || !ocrText.trim()) return '';
  const existingLines = new Set(
    (existingText || '')
      .split('\n')
      .map((l) => l.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim())
      .filter((l) => l.length >= 4)
  );

  const uniqueLines = [];
  for (const rawLine of ocrText.split('\n')) {
    const line = rawLine.trim();
    if (!line) {
      if (uniqueLines.length > 0 && uniqueLines[uniqueLines.length - 1] !== '') {
        uniqueLines.push('');
      }
      continue;
    }
    const norm = line.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (norm.length < 2) continue;
    if (existingLines.has(norm)) continue;

    // Also skip if line is a near-exact substring of a longer digital line
    let isSubstring = false;
    if (norm.length >= 10) {
      for (const ex of existingLines) {
        if (ex.includes(norm) || (ex.length >= 14 && norm.includes(ex) && norm.length < ex.length * 1.2)) {
          isSubstring = true;
          break;
        }
      }
    }
    if (!isSubstring) {
      uniqueLines.push(line);
      existingLines.add(norm);
    }
  }

  return uniqueLines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Formats extracted pages into clean plain text and Markdown documents.
 *
 * @param {string} filename
 * @param {Array} pages - Array of { pageNumber, blocks, rawText, ocrUsed, ocrConfidence, imageCount }
 * @param {Object} options - { removeHeadersFooters, removeDecorations, dehyphenate }
 */
export function cleanAndFormatDocument(filename, pages, options = {}) {
  const {
    removeHeadersFooters = true,
    removeDecorations = true,
    dehyphenate = true,
  } = options;

  const { repeatedHeaders, repeatedFooters } = removeHeadersFooters
    ? detectRepeatedHeadersFooters(pages)
    : { repeatedHeaders: new Set(), repeatedFooters: new Set() };

  let removedHeaderFooterCount = 0;
  let removedDecorationCount = 0;
  const cleanedPages = [];

  for (const page of pages) {
    const blocks = page.blocks || [];
    const plainParts = [];
    const mdParts = [];

    // Identify outermost non-decoration text block indices for safe header/footer removal
    const textIndices = [];
    blocks.forEach((b, idx) => {
      if (b.type === 'text') {
        const t = (b.plain || '').trim();
        if (t.length > 0 && !DECORATION_REGEX.test(t)) textIndices.push(idx);
      }
    });
    const topIdx = textIndices.length > 0 ? textIndices[0] : -1;
    const bottomIdx = textIndices.length > 1 ? textIndices[textIndices.length - 1] : -1;

    for (let i = 0; i < blocks.length; i += 1) {
      const block = blocks[i];
      if (!block) continue;

      if (block.type === 'code') {
        const cleanedCode = cleanCodeBlock(block.plain || '');
        if (!cleanedCode) continue;
        plainParts.push(cleanedCode);
        mdParts.push(`\`\`\`${block.lang || ''}\n${cleanedCode}\n\`\`\``);
        continue;
      }

      if (block.type === 'table') {
        const plainTable = (block.plain || '').replace(/[ \t]+$/gm, '').trim();
        const mdTable = (block.markdown || plainTable).trim();
        if (!plainTable) continue;
        plainParts.push(plainTable);
        mdParts.push(mdTable);
        continue;
      }

      if (block.type === 'placeholder' || block.type === 'ocr') {
        const content = normalizeProseText(block.plain || '');
        if (!content) continue;
        plainParts.push(block.type === 'ocr' ? dedupeConsecutiveLines(content) : content);
        mdParts.push(
          block.type === 'placeholder'
            ? `> ${content}`
            : `**[OCR Extracted Text]**\n\n${dedupeConsecutiveLines(content)}`
        );
        continue;
      }

      const rawText = block.plain || '';
      const trimmed = rawText.trim();
      if (!trimmed) continue;

      // Remove repeated decorative lines
      if (removeDecorations && DECORATION_REGEX.test(trimmed)) {
        removedDecorationCount += 1;
        continue;
      }

      // Remove repeated single-line page headers/footers and standalone edge page numbers
      if (
        removeHeadersFooters &&
        block.type === 'text' &&
        !trimmed.includes('\n') &&
        trimmed.length <= 95 &&
        (i === topIdx || i === bottomIdx)
      ) {
        const key = normalizeHeaderFooterKey(trimmed);
        if (
          (i === topIdx && repeatedHeaders.has(key)) ||
          (i === bottomIdx && repeatedFooters.has(key)) ||
          isStandalonePageNumber(trimmed, page.pageNumber)
        ) {
          removedHeaderFooterCount += 1;
          continue;
        }
      }

      if (block.type === 'heading') {
        const headingText = normalizeProseText(trimmed);
        if (!headingText) continue;
        const level = Math.min(4, Math.max(1, block.level || 2));
        plainParts.push(headingText);
        mdParts.push(`${'#'.repeat(level)} ${headingText}`);
        continue;
      }

      // Normal prose / list block
      let prose = dehyphenate ? dehyphenateProse(rawText) : rawText;
      prose = dedupeConsecutiveLines(prose);
      // Preserve list line breaks while collapsing intra-line spacing
      prose = prose
        .split('\n')
        .map((line) => line.replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').trim())
        .join('\n')
        .trim();

      if (!prose) continue;
      plainParts.push(prose);
      mdParts.push(prose);
    }

    const plainText = collapseBlankLines(plainParts.join('\n\n'));
    const markdownText = collapseBlankLines(mdParts.join('\n\n'));

    cleanedPages.push({
      pageNumber: page.pageNumber,
      plainText: plainText || '[No extractable text found on this page.]',
      markdownText: markdownText || '*[No extractable text found on this page.]*',
      ocrUsed: Boolean(page.ocrUsed),
      ocrConfidence: page.ocrConfidence ?? null,
      imageCount: page.imageCount || 0,
      tableCount: page.tableCount || 0,
      codeBlockCount: page.codeBlockCount || 0,
    });
  }

  // Assemble document with clear AI-readable boundaries and page references
  const plainSections = cleanedPages.map(
    (p) => `--- PAGE ${p.pageNumber} ---\n${p.plainText}`
  );
  const fullPlainText = `DOCUMENT: ${filename}\n\n${plainSections.join('\n\n')}`;

  const mdSections = cleanedPages.map(
    (p) => `## Page ${p.pageNumber}\n\n${p.markdownText}`
  );
  const fullMarkdownText = `# DOCUMENT: ${filename}\n\n${mdSections.join('\n\n---\n\n')}`;

  return {
    plainText: fullPlainText,
    markdownText: fullMarkdownText,
    pages: cleanedPages,
    cleaningSummary: {
      removedHeaderFooterCount,
      removedDecorationCount,
      repeatedHeaderPatterns: repeatedHeaders.size,
      repeatedFooterPatterns: repeatedFooters.size,
    },
  };
}

/**
 * Combines multiple processed documents into a single AI-ready TXT or Markdown string.
 */
export function combineDocuments(results, format = 'txt') {
  const successful = results.filter((r) => r && r.status === 'done');
  if (successful.length === 0) return '';

  if (format === 'md') {
    return successful.map((r) => r.markdownText).join('\n\n========================================\n\n');
  }
  return successful.map((r) => r.plainText).join('\n\n========================================\n\n');
}
