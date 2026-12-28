import { Suspense, lazy } from 'react';
import { IconActivity, IconArrowRight, IconChevronDown, IconClose, IconExternal, IconSend } from './icons.jsx';
import { renderCitations, SourceCard } from './sources.jsx';

const MermaidBlock = lazy(() => import('./MermaidBlock.jsx'));
const MAX_QUESTION_LEN = 2000;

function formatMs(ms = 0) {
  if (!ms) return '0 ms';
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${ms} ms`;
}

function renderAnswerContent(answer, sources, onCite) {
  const text = String(answer || '');
  const parts = text.split(/(```mermaid\s*\n[\s\S]*?```)/gi);
  return parts.map((part, idx) => {
    const m = part.match(/^```mermaid\s*\n([\s\S]*?)```$/i);
    if (m) {
      return (
        <Suspense key={`mmd-${idx}`} fallback={<div className="meta-text">Rendering diagram</div>}>
          <MermaidBlock code={m[1].trim()} compact />
        </Suspense>
      );
    }
    if (!part) return null;
    return <span key={`txt-${idx}`}>{renderCitations(part, sources, onCite)}</span>;
  });
}

export default function AskPanel({
  turns,
  starters,
  isRepoSelected,
  selectedDoc,
  uploadedFileCount,
  busy,
  submitQuestion,
  openInspector,
  activeCite,
  sourceRefs,
  jumpToSource,
  endRef,
  error,
  setError,
  questionInputRef,
  question,
  setQuestion,
  ask,
}) {
  const remaining = MAX_QUESTION_LEN - question.length;
  const showCounter = question.length >= 1800;

  return (
    <>
      <main className="chat">
        <div className="chat-inner">
          {!turns.length && (
            <section className="hero">
              <p className="hero-kicker">
                {isRepoSelected
                  ? `${selectedDoc.fileCount || 0} indexed code paths · ${selectedDoc.branch || 'main'}`
                  : `${uploadedFileCount} uploaded document${uploadedFileCount === 1 ? '' : 's'}`}
              </p>
              <h2>
                {isRepoSelected
                  ? `Query ${selectedDoc.name} with line citations`
                  : 'Search your documents with citations'}
              </h2>
              <p className="hero-sub">
                {isRepoSelected
                  ? 'Reads files live from GitHub without cloning and links each claim to exact source lines using '
                  : 'Streams answers grounded in your indexed passages and links each claim to its source with '}
                <span className="cite-demo">1</span> markers.
              </p>

              <div className="starters">
                {starters.map(prompt => (
                  <button
                    key={prompt}
                    type="button"
                    className="starter-row"
                    disabled={!!busy || (!isRepoSelected && !uploadedFileCount)}
                    onClick={() => submitQuestion(prompt)}
                  >
                    <span>{prompt}</span>
                    <span className="starter-arrow"><IconArrowRight /></span>
                  </button>
                ))}
              </div>

              {!isRepoSelected && !uploadedFileCount && (
                <p className="hero-note">Add a PDF, TXT, or MD file, or connect a public GitHub repo in the library</p>
              )}
            </section>
          )}

          {turns.map((t, i) => (
            <article className="turn" key={i}>
              <div className="q-row">
                <div className="q-bubble">{t.question}</div>
              </div>

              <div className="a-block">
                <div className="a-header">
                  <span className="a-label">Answer</span>
                  {t.streaming && <span className="meta-text">Streaming</span>}
                  {!t.streaming && (t.stats || t.meta) && (
                    <div className="a-meta-right">
                      {t.stats?.shortCircuited && (
                        <span className="meta-text">Skipped LLM</span>
                      )}
                      {!t.stats?.shortCircuited && t.stats?.tokensPerSec != null && (
                        <span className="meta-text">{t.stats.tokensPerSec} tok/s</span>
                      )}
                      {!t.stats?.shortCircuited && t.stats?.totalMs > 0 && (
                        <span className="meta-text">{formatMs(t.stats.totalMs)}</span>
                      )}
                      <button
                        type="button"
                        className="inspect-btn"
                        onClick={() => openInspector(i)}
                      >
                        <IconActivity />
                        <span>Inspect</span>
                      </button>
                    </div>
                  )}
                </div>

                <div className="answer">
                  {renderAnswerContent(t.answer, t.sources, idx => jumpToSource(i, idx))}
                  {t.streaming && <span className="cursor" aria-hidden="true" />}
                </div>

                {t.sources.length > 0 && (
                  <div className="sources">
                    <div className="sources-head">
                      <span>
                        {t.sources.length} {t.sources[0]?.isCode ? 'file' : 'source passage'}{t.sources.length === 1 ? '' : 's'}
                      </span>
                      <span className="sources-origin">
                        {t.sources[0]?.isCode ? 'Live from GitHub' : 'Vector match'}
                      </span>
                    </div>
                    <div className="sources-list">
                      {t.sources.map((s, n) => {
                        const key = `${i}-${n}`;
                        return (
                          <SourceCard
                            key={n}
                            source={s}
                            index={n}
                            highlighted={activeCite === key}
                            cardRef={el => { sourceRefs.current[key] = el; }}
                            showScore
                            IconExternal={IconExternal}
                            IconChevronDown={IconChevronDown}
                          />
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </article>
          ))}

          <div ref={endRef} />
        </div>
      </main>

      <div className="composer-wrap">
        {error && (
          <div className="error-banner" role="alert">
            <span>{error}</span>
            <button type="button" className="icon-close" onClick={() => setError('')} aria-label="Dismiss error">
              <IconClose />
            </button>
          </div>
        )}
        <form className="composer" onSubmit={ask}>
          <input
            ref={questionInputRef}
            aria-label="Question"
            maxLength={MAX_QUESTION_LEN}
            value={question}
            onChange={e => setQuestion(e.target.value)}
            placeholder={selectedDoc ? `Ask about ${selectedDoc.name}` : 'Ask a question'}
            disabled={!!busy}
          />
          {showCounter && (
            <span className={`meta-text composer-counter ${remaining <= 50 ? 'err-text' : ''}`} aria-live="polite">
              {remaining}
            </span>
          )}
          <button
            type="submit"
            className="send-btn"
            disabled={!!busy || !question.trim()}
            aria-label="Ask question"
          >
            {busy ? <span className="spinner" /> : <IconSend />}
          </button>
        </form>
      </div>
    </>
  );
}
