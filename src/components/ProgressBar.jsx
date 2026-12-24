import React from 'react';

export default function ProgressBar({
  label,
  value = 0,
  rightText,
  variant = 'default',
  animated = false,
  icon = null,
}) {
  const clamped = Math.max(0, Math.min(100, Math.round(value)));
  const fillClasses = ['progress-fill'];
  if (variant === 'success') fillClasses.push('success');
  else if (variant === 'warning') fillClasses.push('warning');
  if (animated && clamped > 0 && clamped < 100) fillClasses.push('animated');

  return (
    <div className="progress-wrap" role="progressbar" aria-valuenow={clamped} aria-valuemin={0} aria-valuemax={100}>
      {(label || rightText !== undefined) && (
        <div className="progress-header">
          <span className="progress-label">
            {icon}
            <span>{label}</span>
          </span>
          <span style={{ fontVariantNumeric: 'tabular-nums', flexShrink: 0 }}>
            {rightText !== undefined ? rightText : `${clamped}%`}
          </span>
        </div>
      )}
      <div className="progress-track">
        <div className={fillClasses.join(' ')} style={{ width: `${clamped}%` }} />
      </div>
    </div>
  );
}
