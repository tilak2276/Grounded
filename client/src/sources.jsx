export function renderCitations(text, sources, onCite) {
  return String(text || '').split(/(\[\d+\])/g).map((part, i) => {
    const match = part.match(/^\[(\d+)\]$/);
    if (!match) return part;
    const idx = Number(match[1]) - 1;
    if (idx < 0 || idx >= sources.length) return part;
    return (
      <button
        key={i}
        type="button"
        className="cite"
        onClick={() => onCite(idx)}
        aria-label={`Jump to source ${idx + 1}`}
      >
        {match[1]}
      </button>
    );
  });
}

export function SourceCard({
  source,
  index,
  highlighted,
  cardRef,
  showScore = false,
  IconExternal,
  IconChevronDown,
}) {
  const pct = Math.max(0, Math.min(100, Math.round((source.score || 0) * 100)));
  return (
    <details
      ref={cardRef}
      className={`source-card ${highlighted ? 'highlight' : ''}`}
    >
      <summary>
        <span className="source-num">{index + 1}</span>
        <span className="source-name" title={source.name}>{source.name}</span>
        {source.page ? <span className="anchor-tag">p. {source.page}</span> : null}
        {source.isCode && source.endLine ? (
          <span className="anchor-tag">L{source.startLine || 1}–{source.endLine}</span>
        ) : null}
        <span className="source-right">
          {source.isCode ? (
            source.url ? (
              <a
                href={source.url}
                target="_blank"
                rel="noreferrer"
                className="gh-link"
                onClick={e => e.stopPropagation()}
              >
                <span>GitHub</span>
                <IconExternal />
              </a>
            ) : showScore ? (
              <span className="meta-text">Live</span>
            ) : null
          ) : showScore ? (
            <span className="score-wrap" title={`Cosine similarity: ${(source.score || 0).toFixed(2)}`}>
              <span className="score-bar">
                <span className="score-fill" style={{ width: `${pct}%` }} />
              </span>
              <span className="score-text">{pct}%</span>
            </span>
          ) : null}
          <span className="source-chevron" aria-hidden="true"><IconChevronDown /></span>
        </span>
      </summary>
      {source.isCode ? (
        <pre className="source-code"><code>{source.text}</code></pre>
      ) : (
        <p className="source-text">{source.text}</p>
      )}
    </details>
  );
}
