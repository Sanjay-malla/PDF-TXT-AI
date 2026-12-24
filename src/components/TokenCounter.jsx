import React from 'react';
import { Calculator, Info } from 'lucide-react';
import { formatNumber, formatPercent } from '../utils/formatUtils.js';

export default function TokenCounter({ metrics }) {
  if (!metrics) return null;

  const {
    originalChars = 0,
    cleanedChars = 0,
    reductionPercent = 0,
    estimatedTokens = 0,
    minTokens = 0,
    maxTokens = 0,
  } = metrics;

  return (
    <div className="token-card" aria-label="Estimated token consumption">
      <div className="token-card-header">
        <div className="token-title">
          <Calculator size={16} />
          <span>Token Estimation (Approximate)</span>
        </div>
        <span className="status-badge status-ready">Estimate Only</span>
      </div>

      <div className="token-grid">
        <div className="token-metric">
          <div className="token-metric-label">Original Extracted Chars</div>
          <div className="token-metric-value">{formatNumber(originalChars)}</div>
        </div>

        <div className="token-metric">
          <div className="token-metric-label">Cleaned Chars</div>
          <div className="token-metric-value">{formatNumber(cleanedChars)}</div>
        </div>

        <div className="token-metric">
          <div className="token-metric-label">Estimated Tokens</div>
          <div className="token-metric-value">
            ~{formatNumber(estimatedTokens)}
          </div>
          <div className="stat-sub">
            Range: {formatNumber(minTokens)}–{formatNumber(maxTokens)}
          </div>
        </div>

        <div className="token-metric">
          <div className="token-metric-label">Formatting Overhead Removed</div>
          <div className="token-metric-value" style={{ color: reductionPercent > 0 ? 'var(--success)' : 'inherit' }}>
            {formatPercent(reductionPercent, 1)}
          </div>
          <div className="stat-sub">
            {formatNumber(Math.max(0, originalChars - cleanedChars))} chars cleaned
          </div>
        </div>
      </div>

      <div className="token-disclaimer">
        <Info size={14} style={{ flexShrink: 0, marginTop: 2 }} />
        <span>
          Token counts are estimates because actual tokenization varies across AI models (Codex, Claude, ChatGPT, Gemini).
          Plain TXT does not automatically use fewer tokens than identical text inside a PDF — the savings come from removing
          repeated headers, footers, whitespace bloat, and formatting noise while keeping the full document content intact.
        </span>
      </div>
    </div>
  );
}
