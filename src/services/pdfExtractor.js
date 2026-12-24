import * as pdfjsLib from 'pdfjs-dist';
import { configurePdfWorker } from '../workers/pdfWorker.js';
import { detectTablesInLines } from './tableExtractor.js';
import { recognizeCanvas } from './ocrService.js';
import { deduplicateOcrText } from './textCleaner.js';
import { readFileBytes } from '../utils/fileUtils.js';
import { yieldToMain } from '../utils/formatUtils.js';

configurePdfWorker(pdfjsLib);

const MONO_FONT_HINT = /courier|consolas|menlo|monaco|fira\s*code|mono|jetbrains|inconsolata|source\s*code|hack|dejavusansmono|liberationmono|lucida\s*console|sfmono|cascadia/i;
const BOLD_FONT_HINT = /bold|black|heavy|semibold|demi|extrabold|medi/i;
const BULLET_LINE_HINT = /^(?:[•◦▪▸►‣\-–—*]\s+|\d+[.)]\s+|[a-zA-Z][.)]\s+|\([a-zA-Z0-9]+\)\s+)/;
const CODE_SYNTAX_HINT = /(?:^|\s)(?:function|const|let|var|class|import|export|return|async|await|def|elif|lambda|public|private|protected|void|static|struct|enum|interface|type|SELECT|FROM|WHERE|CREATE TABLE|#include|using namespace)\b|[{};]|=>|===|!==|::|->|\(\s*\)\s*\{|\/\/|\/\*/;

/**
 * Multiplies two 2D affine transform matrices [a, b, c, d, e, f].
 */
function multiplyTransform(m1, m2) {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

/**
 * Returns a human-readable position label for an image bounding box on a page.
 */
function describeImagePosition(x, y, width, height, pageWidth, pageHeight) {
  const centerX = (x + width / 2) / Math.max(pageWidth, 1);
  // PDF Y origin is bottom-left; invert for top-down reading
  const centerY = 1 - (y + height / 2) / Math.max(pageHeight, 1);

  const vertical = centerY < 0.33 ? 'top' : centerY > 0.66 ? 'bottom' : 'middle';
  const horizontal = centerX < 0.33 ? 'left' : centerX > 0.66 ? 'right' : 'center';
  const pctX = Math.max(0, Math.min(100, Math.round(centerX * 100)));
  const pctY = Math.max(0, Math.min(100, Math.round(centerY * 100)));

  return {
    label: `${vertical}-${horizontal}`,
    xPct: pctX,
    yPct: pctY,
    widthPt: Math.round(width),
    heightPt: Math.round(height),
    areaRatio: (Math.abs(width) * Math.abs(height)) / Math.max(pageWidth * pageHeight, 1),
  };
}

/**
 * Inspects a PDF page's operator list to count and locate meaningful images/diagrams.
 */
async function detectEmbeddedImages(page, pageWidth, pageHeight) {
  const images = [];
  const OPS = pdfjsLib.OPS;

  try {
    const opList = await page.getOperatorList();
    const stack = [];
    let ctm = [1, 0, 0, 1, 0, 0];

    for (let i = 0; i < opList.fnArray.length; i += 1) {
      const fn = opList.fnArray[i];
      const args = opList.argsArray[i];

      if (fn === OPS.save) {
        stack.push([...ctm]);
      } else if (fn === OPS.restore) {
        ctm = stack.length > 0 ? stack.pop() : [1, 0, 0, 1, 0, 0];
      } else if (fn === OPS.transform && Array.isArray(args) && args.length === 6) {
        ctm = multiplyTransform(ctm, args);
      } else if (
        fn === OPS.paintImageXObject ||
        fn === OPS.paintInlineImageXObject ||
        fn === OPS.paintImageMaskXObject ||
        fn === OPS.paintImageXObjectRepeat
      ) {
        const width = Math.hypot(ctm[0], ctm[1]);
        const height = Math.hypot(ctm[2], ctm[3]);
        const x = ctm[4];
        const y = ctm[5];

        // Ignore tiny decorative icons, spacer pixels, and thin rule strips
        if (width >= 32 && height >= 32) {
          images.push(describeImagePosition(x, y, width, height, pageWidth, pageHeight));
        }
      }
    }
  } catch {
    // Some malformed PDFs throw inside getOperatorList; treat as 0 detected images gracefully
  }

  return images;
}

/**
 * Normalizes PDF.js textContent items, tags fonts, and strips shadow duplicates.
 */
function extractPositionedItems(textContent, viewport) {
  const styles = textContent.styles || {};
  const rawItems = textContent.items || [];
  const items = [];
  const dedupeMap = new Set();

  for (const item of rawItems) {
    if (!item || typeof item.str !== 'string') continue;
    // Skip pure empty non-EOL items
    if (item.str.length === 0 && !item.hasEOL) continue;
    if (item.str.trim().length === 0 && !item.hasEOL) continue;

    const tx = pdfjsLib.Util.transform(viewport.transform, item.transform || [1, 0, 0, 1, 0, 0]);
    const x = tx[4];
    const y = tx[5]; // Viewport Y grows downward (top-to-bottom)
    const fontHeight = Math.hypot(tx[2], tx[3]) || Math.abs(item.height) || 10;
    const width = Math.abs(item.width || 0) * (viewport.scale || 1);

    const fontName = item.fontName || '';
    const styleMeta = styles[fontName] || {};
    const fontDescriptor = `${fontName} ${styleMeta.fontFamily || ''}`;

    const isMono = MONO_FONT_HINT.test(fontDescriptor);
    const isBold = BOLD_FONT_HINT.test(fontDescriptor);

    const str = item.str;
    // Deduplicate shadow/fake-bold duplicated text drawn at almost identical coords
    if (str.trim().length > 0) {
      const key = `${Math.round(x / 1.5)}:${Math.round(y / 1.5)}:${str.trim()}`;
      if (dedupeMap.has(key)) continue;
      dedupeMap.add(key);
    }

    if (str.length === 0) continue;

    items.push({
      str,
      x,
      endX: x + width,
      y,
      width,
      fontSize: Math.max(4, fontHeight),
      fontName,
      isMono,
      isBold,
      hasEOL: Boolean(item.hasEOL),
    });
  }

  return items;
}

/**
 * Computes median font size for body-text baseline estimation.
 */
function computeMedianFontSize(items) {
  const sizes = [];
  for (const it of items) {
    if (it.str.trim().length >= 3) {
      const weight = Math.min(it.str.trim().length, 15);
      for (let w = 0; w < weight; w += 1) {
        sizes.push(Math.round(it.fontSize * 2) / 2);
      }
    }
  }
  if (sizes.length === 0) return 11;
  sizes.sort((a, b) => a - b);
  return sizes[Math.floor(sizes.length / 2)];
}

/**
 * Groups items into horizontal visual lines based on viewport Y coordinates.
 */
function groupItemsIntoLines(items) {
  if (items.length === 0) return [];
  const sorted = [...items].sort((a, b) => a.y - b.y || a.x - b.x);

  const lines = [];
  let current = [sorted[0]];
  let currentY = sorted[0].y;
  let currentFont = sorted[0].fontSize;

  for (let i = 1; i < sorted.length; i += 1) {
    const item = sorted[i];
    const tolerance = Math.max(Math.min(currentFont, item.fontSize) * 0.48, 2.5);
    if (Math.abs(item.y - currentY) <= tolerance) {
      current.push(item);
      currentY = current.reduce((s, it) => s + it.y, 0) / current.length;
      currentFont = Math.max(currentFont, item.fontSize);
    } else {
      lines.push(buildLineObject(current));
      current = [item];
      currentY = item.y;
      currentFont = item.fontSize;
    }
  }

  if (current.length > 0) {
    lines.push(buildLineObject(current));
  }

  return lines;
}

/**
 * Summarizes a group of same-baseline items into a single line record.
 */
function buildLineObject(rawItems) {
  const items = [...rawItems].sort((a, b) => a.x - b.x);
  const avgFont = items.reduce((s, it) => s + it.fontSize, 0) / Math.max(items.length, 1);
  const minX = items[0].x;
  const maxX = Math.max(...items.map((it) => it.endX));
  const avgY = items.reduce((s, it) => s + it.y, 0) / Math.max(items.length, 1);

  const totalChars = items.reduce((s, it) => s + it.str.trim().length, 0) || 1;
  const monoChars = items.reduce((s, it) => s + (it.isMono ? it.str.trim().length : 0), 0);
  const boldChars = items.reduce((s, it) => s + (it.isBold ? it.str.trim().length : 0), 0);

  const isMono = monoChars / totalChars >= 0.6;
  const isBold = boldChars / totalChars >= 0.6;

  // Join items with smart gap-based spacing
  let text = '';
  for (let i = 0; i < items.length; i += 1) {
    const it = items[i];
    if (i === 0) {
      text += it.str;
      continue;
    }
    const prev = items[i - 1];
    const gap = it.x - prev.endX;
    if (isMono && gap > Math.max(avgFont * 0.45, 3)) {
      const charW = Math.max(avgFont * 0.56, 3.5);
      const spaces = Math.min(24, Math.max(1, Math.round(gap / charW)));
      text += ' '.repeat(spaces) + it.str;
    } else if (
      gap > Math.max(avgFont * 0.14, 1.2) &&
      !text.endsWith(' ') &&
      !it.str.startsWith(' ')
    ) {
      text += ' ' + it.str;
    } else {
      text += it.str;
    }
  }

  return {
    y: avgY,
    minX,
    maxX,
    fontSize: avgFont,
    isMono,
    isBold,
    text: text.replace(/\s+$/g, ''),
    trimmed: text.trim(),
    items,
  };
}

/**
 * Splits a page into left/right reading columns when a clear two-column
 * article layout is detected (preserving full-width titles/headers/footers).
 */
function splitIntoColumnsIfNeeded(lines, pageWidth) {
  if (lines.length < 8 || pageWidth < 300) return [lines];

  const mid = pageWidth / 2;
  const gutterMin = pageWidth * 0.43;
  const gutterMax = pageWidth * 0.57;

  const fullWidth = [];
  const left = [];
  const right = [];

  for (const line of lines) {
    if (!line.trimmed) continue;
    const width = line.maxX - line.minX;
    // Lines spanning across the middle gutter are full-width (title, header, footer, wide table)
    if (line.minX < gutterMin && line.maxX > gutterMax && width > pageWidth * 0.42) {
      fullWidth.push(line);
    } else if (line.maxX <= mid + pageWidth * 0.04) {
      left.push(line);
    } else if (line.minX >= mid - pageWidth * 0.04) {
      right.push(line);
    } else {
      fullWidth.push(line);
    }
  }

  // Require substantial text in BOTH columns and vertical overlap between columns
  if (left.length < 4 || right.length < 4) return [lines];

  const leftTop = Math.min(...left.map((l) => l.y));
  const leftBottom = Math.max(...left.map((l) => l.y));
  const rightTop = Math.min(...right.map((l) => l.y));
  const rightBottom = Math.max(...right.map((l) => l.y));

  const overlapStart = Math.max(leftTop, rightTop);
  const overlapEnd = Math.min(leftBottom, rightBottom);
  const overlap = overlapEnd - overlapStart;
  const minSpan = Math.min(leftBottom - leftTop, rightBottom - rightTop);

  // Confirm genuine parallel columns (not a short table or indented code block)
  if (minSpan <= 0 || overlap / minSpan < 0.45) return [lines];

  const topSpanning = fullWidth.filter((l) => l.y < overlapStart - 6);
  const bottomSpanning = fullWidth.filter((l) => l.y > overlapEnd + 6);
  const middleSpanning = fullWidth.filter((l) => l.y >= overlapStart - 6 && l.y <= overlapEnd + 6);

  // If too many spanning lines appear inside the overlap region, keep normal flow
  if (middleSpanning.length > Math.max(3, (left.length + right.length) * 0.2)) {
    return [lines];
  }

  const ordered = [];
  if (topSpanning.length) ordered.push(topSpanning.sort((a, b) => a.y - b.y));
  ordered.push(left.sort((a, b) => a.y - b.y));
  ordered.push(right.sort((a, b) => a.y - b.y));
  if (bottomSpanning.length) ordered.push(bottomSpanning.sort((a, b) => a.y - b.y));
  return ordered;
}

/**
 * Classifies whether a non-monospace line still strongly looks like source code.
 */
function lineLooksLikeCode(line) {
  const t = line.trimmed;
  if (!t) return false;
  if (line.isMono) return true;
  if (t.length > 140) return false;

  // High syntax indicator match (brackets, semicolons, arrows, keywords)
  if (CODE_SYNTAX_HINT.test(t)) {
    const symbolMatches = t.match(/[{}()[\];=<>+\-*/&|!:#]/g) || [];
    if (symbolMatches.length >= 2) return true;
    if (/^(?:function|const|let|var|def|class|import|export|return|#include|SELECT|CREATE TABLE)\b/.test(t)) {
      return true;
    }
  }
  // Standalone closing braces/brackets
  if (/^[}\]);,]+$/.test(t)) return true;
  return false;
}

/**
 * Converts a sequence of ordered line/table tokens into semantic document blocks:
 * headings, paragraphs/lists, preserved code blocks, and extracted tables.
 */
function assembleSemanticBlocks(lines, bodyFontSize, pageWidth) {
  const tableOrLine = detectTablesInLines(lines, pageWidth);
  const blocks = [];
  let tableCount = 0;
  let codeBlockCount = 0;

  let i = 0;
  while (i < tableOrLine.length) {
    const entry = tableOrLine[i];

    if (entry.type === 'table') {
      tableCount += 1;
      blocks.push({
        type: 'table',
        plain: entry.plain,
        markdown: entry.markdown,
        grid: entry.grid,
      });
      i += 1;
      continue;
    }

    const line = entry.line;
    if (!line.trimmed) {
      i += 1;
      continue;
    }

    // 1. Code block detection (contiguous monospace or strong code lines)
    if (line.isMono || lineLooksLikeCode(line)) {
      const codeLines = [line];
      let j = i + 1;
      while (j < tableOrLine.length && tableOrLine[j].type === 'line') {
        const nextLine = tableOrLine[j].line;
        const yGap = Math.abs(nextLine.y - codeLines[codeLines.length - 1].y);
        const lineSpacing = Math.max(codeLines[codeLines.length - 1].fontSize, 9);
        if (yGap > lineSpacing * 4.0) break;

        if (nextLine.isMono || lineLooksLikeCode(nextLine)) {
          codeLines.push(nextLine);
          j += 1;
        } else if (
          // Allow single short comment/blank-like line sandwiched between code lines
          j + 1 < tableOrLine.length &&
          tableOrLine[j + 1].type === 'line' &&
          (tableOrLine[j + 1].line.isMono || lineLooksLikeCode(tableOrLine[j + 1].line)) &&
          nextLine.trimmed.length <= 80 &&
          (nextLine.trimmed.startsWith('//') || nextLine.trimmed.startsWith('#') || nextLine.trimmed.startsWith('*'))
        ) {
          codeLines.push(nextLine);
          j += 1;
        } else {
          break;
        }
      }

      const isSingleMono = codeLines.length === 1 && codeLines[0].isMono && codeLines[0].trimmed.length >= 4;
      const isStrongSingleCode =
        codeLines.length === 1 &&
        /^(?:function|const|let|var|def|class|import|export|#include|SELECT)\b.*[;{(:]/.test(codeLines[0].trimmed);

      if (codeLines.length >= 2 || isSingleMono || isStrongSingleCode) {
        const baseLeft = Math.min(...codeLines.map((l) => l.minX));
        const avgFont = codeLines.reduce((s, l) => s + l.fontSize, 0) / codeLines.length;
        const charWidth = Math.max(avgFont * 0.56, 3.6);

        const formattedCodeLines = [];
        for (let k = 0; k < codeLines.length; k += 1) {
          const cl = codeLines[k];
          if (k > 0) {
            const gap = Math.abs(cl.y - codeLines[k - 1].y);
            if (gap > Math.max(cl.fontSize * 1.9, 18)) {
              formattedCodeLines.push('');
            }
          }
          const indentSpaces = Math.min(32, Math.max(0, Math.round((cl.minX - baseLeft) / charWidth)));
          formattedCodeLines.push(`${' '.repeat(indentSpaces)}${cl.trimmed}`);
        }

        codeBlockCount += 1;
        blocks.push({
          type: 'code',
          plain: formattedCodeLines.join('\n'),
          lang: guessCodeLanguage(formattedCodeLines.join('\n')),
        });
        i = j;
        continue;
      }
    }

    // 2. Heading detection (based on font-size ratio vs body median or bold short header)
    const sizeRatio = line.fontSize / Math.max(bodyFontSize, 6);
    const isShortHeading =
      line.trimmed.length <= 120 &&
      !BULLET_LINE_HINT.test(line.trimmed) &&
      !/[.!?,;]$/.test(line.trimmed);

    if ((sizeRatio >= 1.22 && isShortHeading) || (line.isBold && sizeRatio >= 1.06 && line.trimmed.length <= 90 && !/[.!?,;]$/.test(line.trimmed))) {
      let level = 3;
      if (sizeRatio >= 1.65) level = 1;
      else if (sizeRatio >= 1.32) level = 2;

      // Merge multi-line heading if next line has the same large font size and tight spacing
      let headingText = line.trimmed;
      let j = i + 1;
      while (j < tableOrLine.length && tableOrLine[j].type === 'line') {
        const nextLine = tableOrLine[j].line;
        const gap = Math.abs(nextLine.y - line.y);
        if (
          Math.abs(nextLine.fontSize - line.fontSize) <= 1.2 &&
          nextLine.isBold === line.isBold &&
          gap <= line.fontSize * 2.1 &&
          nextLine.trimmed.length <= 100 &&
          headingText.length + nextLine.trimmed.length <= 160 &&
          !/[.!?]$/.test(headingText)
        ) {
          headingText += ` ${nextLine.trimmed}`;
          j += 1;
        } else {
          break;
        }
      }

      blocks.push({ type: 'heading', level, plain: headingText });
      i = j;
      continue;
    }

    // 3. Paragraph / List grouping
    const paraLines = [line];
    let j = i + 1;
    while (j < tableOrLine.length && tableOrLine[j].type === 'line') {
      const prevLine = paraLines[paraLines.length - 1];
      const nextLine = tableOrLine[j].line;
      if (!nextLine.trimmed || nextLine.isMono || lineLooksLikeCode(nextLine)) break;

      const nextSizeRatio = nextLine.fontSize / Math.max(bodyFontSize, 6);
      if (nextSizeRatio >= 1.22 && nextLine.trimmed.length <= 120) break;

      const yGap = Math.abs(nextLine.y - prevLine.y);
      const maxParaGap = Math.max(prevLine.fontSize * 1.65, 16);

      // Start new block on noticeable vertical paragraph gap
      if (yGap > maxParaGap) break;

      // Preserve distinct list items on separate lines
      if (BULLET_LINE_HINT.test(nextLine.trimmed) && !BULLET_LINE_HINT.test(prevLine.trimmed)) {
        break;
      }

      paraLines.push(nextLine);
      j += 1;
    }

    // Join prose lines cleanly while keeping bullet/list items line-separated
    const built = [];
    for (let k = 0; k < paraLines.length; k += 1) {
      const txt = paraLines[k].trimmed;
      if (k === 0) {
        built.push(txt);
      } else if (BULLET_LINE_HINT.test(txt)) {
        built.push(`\n${txt}`);
      } else if (/-$/.test(built[built.length - 1]) && /^[a-z]/.test(txt)) {
        // Keep newline so textCleaner's safe dehyphenation rule handles it uniformly
        built.push(`\n${txt}`);
      } else {
        built.push(` ${txt}`);
      }
    }

    blocks.push({
      type: 'text',
      plain: built.join('').trim(),
    });
    i = j;
  }

  return { blocks, tableCount, codeBlockCount };
}

/**
 * Best-effort language tag hint for Markdown fenced code blocks.
 */
function guessCodeLanguage(code) {
  if (!code) return '';
  if (/\b(?:def |elif |from .+ import |print\(|self\.)/.test(code)) return 'python';
  if (/\b(?:function |const |let |=>|console\.log|export default|import .+ from )/.test(code)) return 'javascript';
  if (/\b(?:SELECT |INSERT INTO|CREATE TABLE|ALTER TABLE)\b/i.test(code)) return 'sql';
  if (/\b(?:#include|std::|cout\s*<<|int main\()/.test(code)) return 'cpp';
  if (/\b(?:public class |System\.out\.println|private static void)/.test(code)) return 'java';
  if (/^\s*\{[\s\S]*"[\w-]+"\s*:/.test(code)) return 'json';
  if (/<\/?[a-z][\w-]*[\s>]/i.test(code) && /\b(?:className=|div|section|html|head|body)\b/.test(code)) return 'html';
  return '';
}

/**
 * Renders a PDF.js page into a canvas safely capped for browser memory limits.
 */
async function renderPageToCanvas(page, canvas, desiredScale = 1.9, maxDimension = 2400) {
  const unscaled = page.getViewport({ scale: 1 });
  const longestSide = Math.max(unscaled.width, unscaled.height, 1);
  const cappedScale = Math.min(desiredScale, maxDimension / longestSide);
  const scale = Math.max(0.8, cappedScale);
  const viewport = page.getViewport({ scale });

  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  await page.render({
    canvasContext: ctx,
    viewport,
    intent: 'print',
  }).promise;

  return { width: canvas.width, height: canvas.height, scale };
}

/**
 * Quickly inspects a PDF's page count without running extraction.
 */
export async function inspectPdfPageCount(file) {
  const bytes = await readFileBytes(file);
  const loadingTask = pdfjsLib.getDocument({
    data: bytes,
    useSystemFonts: true,
    isEvalSupported: false,
  });

  let pdfDoc = null;
  try {
    pdfDoc = await loadingTask.promise;
    return pdfDoc.numPages;
  } finally {
    if (pdfDoc) {
      try {
        await pdfDoc.destroy();
      } catch {
        // Ignore destroy errors
      }
    }
  }
}

/**
 * Renders a single PDF page on-demand for the side-by-side preview comparator.
 */
export async function renderPdfPagePreview(file, pageNumber, canvas, targetWidth = 720) {
  const bytes = await readFileBytes(file);
  const loadingTask = pdfjsLib.getDocument({
    data: bytes,
    useSystemFonts: true,
    isEvalSupported: false,
  });

  let pdfDoc = null;
  try {
    pdfDoc = await loadingTask.promise;
    const clampedPage = Math.max(1, Math.min(pageNumber, pdfDoc.numPages));
    const page = await pdfDoc.getPage(clampedPage);
    const unscaled = page.getViewport({ scale: 1 });
    const scale = Math.min(2.2, Math.max(0.5, targetWidth / Math.max(unscaled.width, 1)));
    const viewport = page.getViewport({ scale });

    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({
      canvasContext: ctx,
      viewport,
    }).promise;

    page.cleanup();
    return { numPages: pdfDoc.numPages, pageNumber: clampedPage };
  } finally {
    if (pdfDoc) {
      try {
        await pdfDoc.destroy();
      } catch {
        // Ignore destroy errors
      }
    }
  }
}

/**
 * Extracts structured content from a PDF file page-by-page using PDF.js,
 * invoking Tesseract.js OCR selectively when scanned pages or text-bearing
 * images/diagrams are detected.
 */
export async function extractPdfDocument(file, options = {}, callbacks = {}) {
  const {
    ocrMode = 'auto', // 'auto' | 'force' | 'skip'
    ocrLanguage = 'eng',
  } = options;

  const {
    signal,
    onProgress,
    onOcrProgress,
    onPageComplete,
  } = callbacks;

  const bytes = await readFileBytes(file);
  if (signal?.aborted) {
    throw new DOMException('Cancelled', 'AbortError');
  }

  const loadingTask = pdfjsLib.getDocument({
    data: bytes,
    useSystemFonts: true,
    isEvalSupported: false,
  });

  let pdfDoc = null;
  let reusableCanvas = null;

  try {
    pdfDoc = await loadingTask.promise;
    const totalPages = pdfDoc.numPages;

    const extractedPages = [];
    let totalRawChars = 0;
    let ocrPagesCount = 0;
    let totalTables = 0;
    let totalCodeBlocks = 0;
    let totalImages = 0;

    if (onProgress) {
      onProgress({
        currentPage: 0,
        totalPages,
        phase: 'extracting',
        message: `Opened PDF (${totalPages} ${totalPages === 1 ? 'page' : 'pages'}). Starting extraction...`,
      });
    }

    for (let pageNum = 1; pageNum <= totalPages; pageNum += 1) {
      if (signal?.aborted) {
        throw new DOMException('Cancelled', 'AbortError');
      }

      const page = await pdfDoc.getPage(pageNum);
      const viewport = page.getViewport({ scale: 1 });
      const textContent = await page.getTextContent({ includeMarkedContent: false });
      const images = await detectEmbeddedImages(page, viewport.width, viewport.height);
      totalImages += images.length;

      const positionedItems = extractPositionedItems(textContent, viewport);
      const bodyFontSize = computeMedianFontSize(positionedItems);
      const visualLines = groupItemsIntoLines(positionedItems);
      const columnGroups = splitIntoColumnsIfNeeded(visualLines, viewport.width);

      let pageBlocks = [];
      let pageTables = 0;
      let pageCodeBlocks = 0;

      for (const colLines of columnGroups) {
        const assembled = assembleSemanticBlocks(colLines, bodyFontSize, viewport.width);
        pageBlocks = pageBlocks.concat(assembled.blocks);
        pageTables += assembled.tableCount;
        pageCodeBlocks += assembled.codeBlockCount;
      }

      totalTables += pageTables;
      totalCodeBlocks += pageCodeBlocks;

      const digitalText = pageBlocks.map((b) => b.plain || '').join('\n\n');
      const alphaNumChars = (digitalText.match(/[a-zA-Z0-9]/g) || []).length;
      const isScannedLike = alphaNumChars < 45;
      const hasSignificantVisual = images.some((img) => img.areaRatio >= 0.08 || (img.widthPt >= 120 && img.heightPt >= 80));

      let shouldRunOcr = false;
      if (ocrMode === 'force') {
        shouldRunOcr = true;
      } else if (ocrMode === 'auto') {
        shouldRunOcr = (isScannedLike && (images.length > 0 || alphaNumChars < 10)) || hasSignificantVisual;
      }

      let ocrUsed = false;
      let ocrConfidence = null;
      let rawPageChars = digitalText.length;

      if (shouldRunOcr) {
        if (!reusableCanvas) {
          reusableCanvas = document.createElement('canvas');
        }

        if (onProgress) {
          onProgress({
            currentPage: pageNum,
            totalPages,
            phase: 'ocr',
            message: isScannedLike
              ? `Running OCR on scanned page ${pageNum}/${totalPages}...`
              : `Running OCR on images/diagrams on page ${pageNum}/${totalPages}...`,
          });
        }

        try {
          await renderPageToCanvas(page, reusableCanvas, 1.9, 2400);
          const ocrResult = await recognizeCanvas(reusableCanvas, {
            language: ocrLanguage,
            signal,
            onProgress: (p) => {
              if (onOcrProgress) {
                onOcrProgress({
                  page: pageNum,
                  totalPages,
                  progress: p.progress,
                  status: p.status,
                });
              }
            },
          });

          ocrUsed = true;
          ocrConfidence = ocrResult.confidence;
          ocrPagesCount += 1;

          const ocrText = (ocrResult.text || '').trim();
          rawPageChars += ocrText.length;

          if (isScannedLike && ocrText.length >= 10) {
            // For scanned pages, use OCR result as primary page content
            pageBlocks = [{ type: 'ocr', plain: ocrText }];
            if (ocrConfidence < 40 && images.length > 0) {
              pageBlocks.push({
                type: 'placeholder',
                plain: `[IMAGE/DIAGRAM: Page ${pageNum}, ${images.length} visual element(s) — OCR confidence was low (${ocrConfidence}%); some visual details may not be captured in text.]`,
              });
            }
          } else if (ocrText.length >= 10) {
            // For hybrid pages, append only unique visual/diagram text not already extracted digitally
            const uniqueOcr = deduplicateOcrText(ocrText, digitalText);
            if (uniqueOcr.length >= 8) {
              pageBlocks.push({
                type: 'ocr',
                plain: uniqueOcr,
              });
            } else if (images.length > 0) {
              const firstImg = images[0];
              pageBlocks.push({
                type: 'placeholder',
                plain: `[IMAGE/DIAGRAM: Page ${pageNum}, ${images.length} embedded image(s) (e.g. ${firstImg.label}, ~${firstImg.xPct}% X / ${firstImg.yPct}% Y, ${firstImg.widthPt}x${firstImg.heightPt}pt) — visual content could not be reliably converted to text.]`,
              });
            }
          } else if (images.length > 0) {
            const firstImg = images[0];
            pageBlocks.push({
              type: 'placeholder',
              plain: `[IMAGE/DIAGRAM: Page ${pageNum}, ${images.length} embedded image(s) (e.g. ${firstImg.label}, ~${firstImg.xPct}% X / ${firstImg.yPct}% Y, ${firstImg.widthPt}x${firstImg.heightPt}pt) — no reliable text detected by OCR.]`,
            });
          }
        } catch (ocrErr) {
          if (signal?.aborted || ocrErr?.name === 'AbortError') {
            throw new DOMException('Cancelled', 'AbortError');
          }
          // Non-fatal OCR error on a single page: preserve digital text and add explicit note
          pageBlocks.push({
            type: 'placeholder',
            plain: `[OCR SKIPPED ON PAGE ${pageNum}: ${ocrErr?.message || 'OCR could not process page image.'}]`,
          });
        } finally {
          // Immediately free rendered canvas backing store to stay memory-safe
          reusableCanvas.width = 0;
          reusableCanvas.height = 0;
        }
      } else if (images.length > 0) {
        // OCR skipped or not triggered for small images — document presence clearly
        const significantImages = images.filter((img) => img.widthPt >= 60 && img.heightPt >= 45);
        for (let idx = 0; idx < Math.min(significantImages.length, 4); idx += 1) {
          const img = significantImages[idx];
          pageBlocks.push({
            type: 'placeholder',
            plain: `[IMAGE/DIAGRAM: Page ${pageNum}, position ${img.label} (~${img.xPct}% X, ${img.yPct}% Y), size ~${img.widthPt}x${img.heightPt}pt — visual content not converted to text.]`,
          });
        }
        if (significantImages.length > 4) {
          pageBlocks.push({
            type: 'placeholder',
            plain: `[IMAGE/DIAGRAM: Page ${pageNum} contains ${significantImages.length - 4} additional embedded image(s) not converted to text.]`,
          });
        }
      }

      totalRawChars += rawPageChars;

      extractedPages.push({
        pageNumber: pageNum,
        blocks: pageBlocks,
        ocrUsed,
        ocrConfidence,
        imageCount: images.length,
        tableCount: pageTables,
        codeBlockCount: pageCodeBlocks,
      });

      // Release PDF.js internal page objects & caches immediately
      page.cleanup();

      if (onPageComplete) {
        onPageComplete({ pageNumber: pageNum, totalPages, ocrUsed });
      }
      if (onProgress) {
        onProgress({
          currentPage: pageNum,
          totalPages,
          phase: 'extracting',
          message: `Extracted page ${pageNum} of ${totalPages}${ocrUsed ? ' (OCR applied)' : ''}...`,
        });
      }

      // Yield to event loop so React UI, progress bars, and Cancel button stay responsive
      await yieldToMain();
    }

    return {
      totalPages,
      pages: extractedPages,
      rawCharCount: totalRawChars,
      stats: {
        ocrPagesCount,
        tableCount: totalTables,
        codeBlockCount: totalCodeBlocks,
        imageCount: totalImages,
      },
    };
  } finally {
    if (reusableCanvas) {
      reusableCanvas.width = 0;
      reusableCanvas.height = 0;
      reusableCanvas = null;
    }
    if (pdfDoc) {
      try {
        await pdfDoc.destroy();
      } catch {
        // Ignore cleanup errors
      }
    }
  }
}
