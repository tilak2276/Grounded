import { useCallback, useEffect, useRef, useState } from 'react';
import MermaidBlock from './MermaidBlock.jsx';
import { renderCitations, SourceCard } from './sources.jsx';

const DIAGRAM_TYPES = [
  { id: 'auto', label: 'Auto' },
  { id: 'architecture', label: 'Architecture' },
  { id: 'flow', label: 'Flow' },
  { id: 'concept', label: 'Concept' },
];

function cacheKey(userId, scopeKey) {
  return `rag-explain:${userId || 'anon'}:${scopeKey}`;
}

function loadCached(userId, scopeKey) {
  if (!userId) return null;
  try {
    const raw = localStorage.getItem(cacheKey(userId, scopeKey));
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function saveCached(userId, scopeKey, data) {
  if (!userId) return;
  try {
    if (data) localStorage.setItem(cacheKey(userId, scopeKey), JSON.stringify(data));
    else localStorage.removeItem(cacheKey(userId, scopeKey));
  } catch { /* ignore storage quota errors */ }
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportPngFromSvg(svgMarkup, filename) {
  return new Promise((resolve, reject) => {
    const parser = new DOMParser();
    const doc = parser.parseFromString(svgMarkup, 'image/svg+xml');
    const svgEl = doc.querySelector('svg');
    if (!svgEl) return reject(new Error('No SVG available to export'));
    const viewBox = (svgEl.getAttribute('viewBox') || '').split(/\s+/).map(Number);
    const width = viewBox[2] || Number(svgEl.getAttribute('width')) || 1200;
    const height = viewBox[3] || Number(svgEl.getAttribute('height')) || 800;
    svgEl.setAttribute('width', String(width));
    svgEl.setAttribute('height', String(height));
    const serialized = new XMLSerializer().serializeToString(svgEl);
    const img = new Image();
    img.onload = () => {
      const scale = 2;
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.scale(scale, scale);
      ctx.drawImage(img, 0, 0, width, height);
      canvas.toBlob(blob => {
        if (!blob) return reject(new Error('PNG export failed'));
        downloadBlob(blob, filename);
        resolve();
      }, 'image/png');
    };
    img.onerror = () => reject(new Error('PNG export failed'));
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(serialized)}`;
  });
}

function slugFile(title = 'diagram') {
  return String(title).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'diagram';
}

export default function ExplainPanel({
  userId,
  selectedDoc,
  isRepoSelected,
  uploadedFileCount,
  authApi,
  busy,
  setBusy,
  setError,
  error,
  onAskNode,
  onQuizNode,
  IconExternal,
  IconChevronDown,
  IconArrowRight,
  IconClose,
  IconCopy,
  IconCheck,
}) {
  const scopeKey = selectedDoc?._id || 'all';
  const [diagramType, setDiagramType] = useState('auto');
  const [focus, setFocus] = useState('');
  const [result, setResult] = useState(() => loadCached(userId, scopeKey));
  const [renderedSvg, setRenderedSvg] = useState('');
  const [renderError, setRenderError] = useState('');
  const [zoom, setZoom] = useState(1);
  const [showCode, setShowCode] = useState(false);
  const [copied, setCopied] = useState(false);
  const [activeCiteIdx, setActiveCiteIdx] = useState(-1);
  const sourceRefs = useRef({});

  const canGenerate = isRepoSelected || uploadedFileCount > 0;
  const scopeLabel = selectedDoc
    ? isRepoSelected
      ? `${selectedDoc.name} (${selectedDoc.branch})`
      : selectedDoc.name
    : `All uploaded files (${uploadedFileCount})`;

  useEffect(() => {
    const cached = loadCached(userId, scopeKey);
    setResult(cached);
    setRenderedSvg('');
    setRenderError('');
    setZoom(1);
    setShowCode(false);
  }, [userId, scopeKey]);

  const jumpToSource = useCallback(idx => {
    setActiveCiteIdx(idx);
    const el = sourceRefs.current[idx];
    if (el) {
      el.open = true;
      el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
    setTimeout(() => setActiveCiteIdx(curr => (curr === idx ? -1 : curr)), 2000);
  }, []);

  const generate = async e => {
    if (e) e.preventDefault();
    if (!canGenerate || busy) return;
    setBusy('Generating grounded diagram');
    setError('');
    setRenderError('');
    try {
      const data = await authApi('/explain/diagram', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          docId: selectedDoc?._id || '',
          type: diagramType,
          focus: focus.trim(),
        }),
      });
      setResult(data);
      saveCached(userId, scopeKey, data);
      setZoom(1);
      setShowCode(false);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  };

  const copyCode = async () => {
    const code = result?.diagram?.mermaid;
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* ignore clipboard errors */ }
  };

  const handleExportSvg = () => {
    if (!renderedSvg) return;
    const blob = new Blob([renderedSvg], { type: 'image/svg+xml;charset=utf-8' });
    downloadBlob(blob, `${slugFile(result?.diagram?.title)}.svg`);
  };

  const handleExportPng = async () => {
    if (!renderedSvg) return;
    try {
      await exportPngFromSvg(renderedSvg, `${slugFile(result?.diagram?.title)}.png`);
    } catch (err) {
      setError(err.message);
    }
  };

  const sources = result?.sources || [];
  const nodes = result?.diagram?.nodes || [];
  const importEdgeCount = result?.importEdges?.length || 0;

  return (
    <main className="chat">
      <div className="chat-inner">
        {error && (
          <div className="error-banner int-error" role="alert">
            <span>{error}</span>
            <button type="button" className="icon-close" onClick={() => setError('')} aria-label="Dismiss error">
              <IconClose />
            </button>
          </div>
        )}

        <section className={`exp-header ${result ? 'is-compact' : 'hero int-setup'}`}>
          <p className="hero-kicker">{scopeLabel}</p>
          {!result && (
            <>
              <h2>Explain with grounded Mermaid diagrams</h2>
              <p className="hero-sub">
                Generates an architecture, flow, or concept diagram from your selected {isRepoSelected ? 'repository files' : 'uploaded documents'} where every node links directly to a cited source.
              </p>
            </>
          )}

          <form className="int-config" onSubmit={generate}>
            <div className="exp-controls-row">
              <div className="int-field">
                <span className="field-label">Diagram type</span>
                <div className="source-tabs int-seg" role="radiogroup" aria-label="Diagram type">
                  {DIAGRAM_TYPES.map(t => (
                    <button
                      key={t.id}
                      type="button"
                      role="radio"
                      aria-checked={diagramType === t.id}
                      className={`source-tab ${diagramType === t.id ? 'active' : ''}`}
                      onClick={() => setDiagramType(t.id)}
                      disabled={!!busy}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>

              <label className="field-group exp-focus">
                <span className="field-label">Focus (optional)</span>
                <input
                  type="text"
                  className="field-input"
                  maxLength={200}
                  placeholder={isRepoSelected ? 'Auth flow, API routing, RAG pipeline' : 'Key process, architecture, policy flow'}
                  value={focus}
                  onChange={e => setFocus(e.target.value)}
                  disabled={!!busy}
                />
              </label>
            </div>

            <div className="int-setup-actions">
              <button type="submit" className="btn-primary int-start-btn" disabled={!canGenerate || !!busy}>
                <span>{busy ? busy : result ? 'Regenerate diagram' : 'Generate diagram'}</span>
                {!busy && <IconArrowRight />}
              </button>
              {!canGenerate && (
                <span className="field-hint">Upload a document or select a GitHub repo first</span>
              )}
            </div>
          </form>
        </section>

        {result && (
          <section className="exp-result">
            <div className="exp-title-row">
              <div className="exp-title-wrap">
                <h2 className="exp-title">{result.diagram.title}</h2>
                <p className="exp-coverage" title={result.coverage?.label}>
                  {result.coverage?.label}
                </p>
              </div>
              <div className="exp-toolbar">
                <div className="exp-zoom" role="group" aria-label="Diagram zoom">
                  <button
                    type="button"
                    className="btn-secondary btn-xs"
                    onClick={() => setZoom(z => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                    aria-label="Zoom out"
                  >
                    −
                  </button>
                  <button
                    type="button"
                    className="btn-secondary btn-xs int-mono"
                    onClick={() => setZoom(1)}
                    aria-label="Reset zoom"
                  >
                    {Math.round(zoom * 100)}%
                  </button>
                  <button
                    type="button"
                    className="btn-secondary btn-xs"
                    onClick={() => setZoom(z => Math.min(2, Number((z + 0.25).toFixed(2))))}
                    aria-label="Zoom in"
                  >
                    +
                  </button>
                </div>
                <button type="button" className="btn-secondary btn-xs" onClick={handleExportSvg} disabled={!renderedSvg}>
                  SVG
                </button>
                <button type="button" className="btn-secondary btn-xs" onClick={handleExportPng} disabled={!renderedSvg}>
                  PNG
                </button>
                <button type="button" className="btn-secondary btn-xs" onClick={copyCode}>
                  {copied ? <IconCheck /> : <IconCopy />}
                  <span>{copied ? 'Copied' : 'Copy'}</span>
                </button>
                <button type="button" className="btn-secondary btn-xs" onClick={() => setShowCode(v => !v)}>
                  {showCode ? 'Hide code' : 'Mermaid code'}
                </button>
              </div>
            </div>

            {result.diagram.summary && (
              <p className="answer">
                {renderCitations(result.diagram.summary, sources, jumpToSource)}
              </p>
            )}

            {renderError ? (
              <div className="error-banner int-error" role="alert">
                <span>Diagram render error: {renderError}</span>
                <button type="button" className="btn-secondary btn-xs" onClick={generate} disabled={!!busy}>
                  Retry
                </button>
              </div>
            ) : (
              <MermaidBlock
                code={result.diagram.mermaid}
                zoom={zoom}
                onSvg={setRenderedSvg}
                onError={setRenderError}
              />
            )}

            {showCode && (
              <pre className="source-code exp-code"><code>{result.diagram.mermaid}</code></pre>
            )}

            <div className="exp-nodes">
              <div className="sources-head">
                <span>Diagram nodes</span>
                <span className="sources-origin">
                  {result.retried ? 'Auto-repaired · ' : ''}
                  {importEdgeCount > 0 ? `${importEdgeCount} verified import${importEdgeCount === 1 ? '' : 's'} · ` : ''}
                  {nodes.length} grounded node{nodes.length === 1 ? '' : 's'}
                </span>
              </div>
              <div className="exp-node-grid">
                {nodes.map((node, i) => {
                  const srcIdx = node.sourceIndex - 1;
                  const src = sources[srcIdx];
                  return (
                    <div key={`${node.id}-${i}`} className="exp-node-card">
                      <button
                        type="button"
                        className="exp-node-main"
                        onClick={() => jumpToSource(srcIdx)}
                      >
                        <div className="exp-node-head">
                          <span className="exp-node-label">{node.label}</span>
                          <span className="cite">{node.sourceIndex}</span>
                        </div>
                        {node.description && (
                          <p className="exp-node-desc">{node.description}</p>
                        )}
                        {src && (
                          <span className="meta-text exp-node-src">
                            {src.name}{src.page ? `, p. ${src.page}` : ''}
                          </span>
                        )}
                      </button>
                      {(onAskNode || onQuizNode) && (
                        <div className="exp-node-actions">
                          {onAskNode && (
                            <button
                              type="button"
                              className="exp-node-link"
                              onClick={() => onAskNode(`Explain "${node.label}" in detail and how it connects to the rest of the source.`)}
                            >
                              Ask about this
                            </button>
                          )}
                          {onQuizNode && (
                            <button
                              type="button"
                              className="exp-node-link"
                              onClick={() => onQuizNode(node.label)}
                            >
                              Quiz me
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {sources.length > 0 && (
              <div className="sources">
                <div className="sources-head">
                  <span>Source context</span>
                  <span className="sources-origin">{result.isRepo ? 'Live from GitHub' : 'Document excerpt'}</span>
                </div>
                <div className="sources-list">
                  {sources.map((s, idx) => (
                    <SourceCard
                      key={idx}
                      source={s}
                      index={idx}
                      highlighted={activeCiteIdx === idx}
                      cardRef={el => { sourceRefs.current[idx] = el; }}
                      IconExternal={IconExternal}
                      IconChevronDown={IconChevronDown}
                    />
                  ))}
                </div>
              </div>
            )}
          </section>
        )}
      </div>
    </main>
  );
}
