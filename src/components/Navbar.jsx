import React from 'react';
import { FileText } from 'lucide-react';
import ThemeToggle from './ThemeToggle.jsx';

export default function Navbar({ theme, onToggleTheme, hasFiles, hasResults }) {
  return (
    <header className="navbar">
      <div className="container navbar-inner">
        <a href="#top" className="brand">
          <span className="brand-icon" aria-hidden="true">
            <FileText size={18} />
          </span>
          <span>PDF→TXT AI</span>
          <span className="brand-tag">Local</span>
        </a>

        <nav className="nav-links" aria-label="Section navigation">
          <a href="#upload">Upload</a>
          {hasFiles && <a href="#dashboard">Dashboard</a>}
          {hasResults && <a href="#preview">Preview</a>}
          {hasResults && <a href="#download">Download</a>}
        </nav>

        <div className="nav-actions">
          <ThemeToggle theme={theme} onToggle={onToggleTheme} />
        </div>
      </div>
    </header>
  );
}
