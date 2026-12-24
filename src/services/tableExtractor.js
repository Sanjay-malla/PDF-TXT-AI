/**
 * Detects tabular regions from spatially grouped PDF text lines and renders
 * them as readable plain-text tables and Markdown pipe tables.
 */

const MIN_TABLE_ROWS = 2;
const MIN_TABLE_COLS = 2;

/**
 * Splits a single line's text items into cell chunks wherever there is a
 * meaningful horizontal gap indicating column separation.
 */
export function splitLineIntoCells(line) {
  const items = (line.items || []).filter((it) => it.str && it.str.trim().length > 0);
  if (items.length === 0) return [];

  const sorted = [...items].sort((a, b) => a.x - b.x);
  const baseFont = line.fontSize || 10;
  // Column gap threshold: wider than normal word space (~0.35em)
  const gapThreshold = Math.max(baseFont * 1.15, 11);

  const cells = [];
  let current = {
    text: sorted[0].str,
    x: sorted[0].x,
    endX: sorted[0].endX ?? sorted[0].x + (sorted[0].width || 0),
  };

  for (let i = 1; i < sorted.length; i += 1) {
    const item = sorted[i];
    const gap = item.x - current.endX;
    if (gap > gapThreshold) {
      cells.push({
        text: current.text.replace(/\s+/g, ' ').trim(),
        x: current.x,
        endX: current.endX,
      });
      current = {
        text: item.str,
        x: item.x,
        endX: item.endX ?? item.x + (item.width || 0),
      };
    } else {
      const needsSpace = gap > Math.max(baseFont * 0.14, 1.2) && !current.text.endsWith(' ') && !item.str.startsWith(' ');
      current.text += (needsSpace ? ' ' : '') + item.str;
      current.endX = Math.max(current.endX, item.endX ?? item.x + (item.width || 0));
    }
  }

  cells.push({
    text: current.text.replace(/\s+/g, ' ').trim(),
    x: current.x,
    endX: current.endX,
  });

  return cells.filter((c) => c.text.length > 0);
}

/**
 * Checks whether a candidate group of cell-rows is likely a real table
 * rather than two-column prose paragraphs.
 */
function isLikelyTable(rows, pageWidth) {
  if (rows.length < MIN_TABLE_ROWS) return false;

  const colCounts = rows.map((r) => r.cells.length);
  const maxCols = Math.max(...colCounts);
  if (maxCols < MIN_TABLE_COLS) return false;

  // Guard against two-column prose: if strictly 2 columns and average cell text is very long,
  // it's probably prose columns rather than a table.
  const allCells = rows.flatMap((r) => r.cells);
  const avgCellLen = allCells.reduce((acc, c) => acc + c.text.length, 0) / Math.max(allCells.length, 1);

  if (maxCols === 2 && avgCellLen > 38) {
    return false;
  }

  // If 2 columns, check that at least one cell looks short/label-like or numeric
  if (maxCols === 2) {
    const shortRatio = allCells.filter((c) => c.text.length <= 28).length / Math.max(allCells.length, 1);
    const hasNumeric = allCells.some((c) => /\d/.test(c.text));
    if (shortRatio < 0.6 && !hasNumeric) return false;
  }

  // Ensure lines are not separated by giant vertical gaps unrelated to a table
  if (rows.length >= 2) {
    const gaps = [];
    for (let i = 1; i < rows.length; i += 1) {
      gaps.push(Math.abs(rows[i - 1].y - rows[i].y));
    }
    const maxGap = Math.max(...gaps);
    const avgFont = rows.reduce((s, r) => s + (r.fontSize || 10), 0) / rows.length;
    if (maxGap > avgFont * 4.5 && rows.length <= 3) return false;
  }

  // Verify column X-clusters align reasonably well
  const clusters = buildColumnClusters(rows, pageWidth);
  if (clusters.length < MIN_TABLE_COLS) return false;

  // Reject single-row headers with wildly misaligned follow-up
  const alignedRows = rows.filter((r) => r.cells.length >= 2).length;
  return alignedRows >= MIN_TABLE_ROWS;
}

/**
 * Clusters cell left-edges (or centers) into ordered table columns.
 */
function buildColumnClusters(rows, pageWidth = 600) {
  const tolerance = Math.max(pageWidth * 0.035, 16);
  const starts = [];

  for (const row of rows) {
    for (const cell of row.cells) {
      starts.push(cell.x);
    }
  }
  starts.sort((a, b) => a - b);

  const clusters = [];
  for (const x of starts) {
    const existing = clusters.find((c) => Math.abs(x - c.center) <= tolerance);
    if (existing) {
      existing.values.push(x);
      existing.center = existing.values.reduce((a, b) => a + b, 0) / existing.values.length;
    } else {
      clusters.push({ center: x, values: [x], min: x, max: x });
    }
  }

  // Keep clusters that appear in at least 2 rows or hold significant data
  const significant = clusters.filter((c) => c.values.length >= Math.min(2, rows.length));
  return significant
    .sort((a, b) => a.center - b.center)
    .map((c) => ({ center: c.center }));
}

/**
 * Maps each row's cells into a fixed-width grid matching the detected columns.
 */
function mapRowsToGrid(rows, columns) {
  const grid = [];

  for (const row of rows) {
    const mapped = new Array(columns.length).fill('');
    for (const cell of row.cells) {
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < columns.length; i += 1) {
        const dist = Math.abs(cell.x - columns[i].center);
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = i;
        }
      }
      mapped[bestIdx] = mapped[bestIdx] ? `${mapped[bestIdx]} ${cell.text}` : cell.text;
    }
    grid.push(mapped);
  }

  // Drop columns that ended up completely empty
  const keepCols = [];
  for (let c = 0; c < columns.length; c += 1) {
    if (grid.some((r) => r[c].trim().length > 0)) {
      keepCols.push(c);
    }
  }

  return grid.map((r) => keepCols.map((c) => r[c].trim()));
}

/**
 * Formats a 2D table grid as clean padded plain text.
 */
export function formatTablePlain(grid) {
  if (!grid || grid.length === 0) return '';
  const colCount = Math.max(...grid.map((r) => r.length));
  const widths = new Array(colCount).fill(0);

  for (const row of grid) {
    for (let c = 0; c < colCount; c += 1) {
      const len = (row[c] || '').length;
      if (len > widths[c]) widths[c] = Math.min(len, 60);
    }
  }

  const lines = grid.map((row, rowIdx) => {
    const formatted = [];
    for (let c = 0; c < colCount; c += 1) {
      const cell = row[c] || '';
      formatted.push(c === colCount - 1 ? cell : cell.padEnd(widths[c], ' '));
    }
    const line = formatted.join(' | ').trimEnd();
    if (rowIdx === 0 && grid.length > 1) {
      const sep = widths
        .map((w) => '-'.repeat(Math.max(w, 3)))
        .join('-+-');
      return `${line}\n${sep}`;
    }
    return line;
  });

  return lines.join('\n');
}

/**
 * Formats a 2D table grid as a GitHub-Flavored Markdown table.
 */
export function formatTableMarkdown(grid) {
  if (!grid || grid.length === 0) return '';
  const colCount = Math.max(...grid.map((r) => r.length));
  const escapePipe = (text) => (text || '').replace(/\|/g, '\\|').replace(/\n/g, ' ');

  const header = grid[0];
  const headerLine = `| ${Array.from({ length: colCount }, (_, i) => escapePipe(header[i])).join(' | ')} |`;
  const sepLine = `| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`;
  const bodyLines = grid.slice(1).map(
    (row) => `| ${Array.from({ length: colCount }, (_, i) => escapePipe(row[i])).join(' | ')} |`
  );

  return [headerLine, sepLine, ...bodyLines].join('\n');
}

/**
 * Scans an array of grouped lines and returns blocks where contiguous table
 * regions are extracted into { type: 'table', grid, plain, markdown, rows }
 * and non-table lines remain { type: 'line', line }.
 */
export function detectTablesInLines(lines, pageWidth = 600) {
  const result = [];
  let i = 0;

  while (i < lines.length) {
    const current = lines[i];

    // Skip monospace code lines from table detection
    if (current.isMono) {
      result.push({ type: 'line', line: current });
      i += 1;
      continue;
    }

    const cells = splitLineIntoCells(current);
    if (cells.length >= MIN_TABLE_COLS) {
      const run = [{ ...current, cells }];
      let j = i + 1;
      let prevY = current.y;
      const baseFont = current.fontSize || 10;

      while (j < lines.length) {
        const next = lines[j];
        if (next.isMono) break;
        const yGap = Math.abs(prevY - next.y);
        // Stop table run on large section break
        if (yGap > Math.max(baseFont * 3.8, 36)) break;

        const nextCells = splitLineIntoCells(next);
        if (nextCells.length >= MIN_TABLE_COLS) {
          run.push({ ...next, cells: nextCells });
          prevY = next.y;
          j += 1;
        } else if (
          nextCells.length === 1 &&
          run.length >= 1 &&
          j + 1 < lines.length &&
          splitLineIntoCells(lines[j + 1]).length >= MIN_TABLE_COLS &&
          yGap <= baseFont * 2.2
        ) {
          // Single-cell wrapped continuation inside a table
          run.push({ ...next, cells: nextCells });
          prevY = next.y;
          j += 1;
        } else {
          break;
        }
      }

      if (isLikelyTable(run, pageWidth)) {
        const columns = buildColumnClusters(run, pageWidth);
        const grid = mapRowsToGrid(run, columns);
        if (grid.length >= MIN_TABLE_ROWS && (grid[0]?.length || 0) >= MIN_TABLE_COLS) {
          result.push({
            type: 'table',
            grid,
            plain: formatTablePlain(grid),
            markdown: formatTableMarkdown(grid),
            lineCount: run.length,
            y: run[0].y,
          });
          i = j;
          continue;
        }
      }

      // Not a table; emit line normally
      result.push({ type: 'line', line: current });
      i += 1;
    } else {
      result.push({ type: 'line', line: current });
      i += 1;
    }
  }

  return result;
}
