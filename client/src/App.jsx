import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import AskPanel from './AskPanel.jsx';
import AuthScreen, { AuthSkeleton } from './AuthScreen.jsx';
import ErrorBoundary from './ErrorBoundary.jsx';
import InspectorDrawer from './InspectorDrawer.jsx';
import Sidebar from './Sidebar.jsx';
import {
  IconArrowRight,
  IconCheck,
  IconChevronDown,
  IconClose,
  IconCopy,
  IconExternal,
  IconLogo,
  IconPanelLeft,
} from './icons.jsx';

const InterviewPanel = lazy(() => import('./InterviewPanel.jsx'));
const ExplainPanel = lazy(() => import('./ExplainPanel.jsx'));

const DOC_STARTERS = [
  'Summarize the main points of this document',
  'List key numbers, dates, and deadlines mentioned',
  'Extract the most important policies or requirements',
];
const REPO_STARTERS = [
  'Explain how this repository is structured',
  'Walk through the main entry point and core flow',
  'Locate API routes, configuration, and key logic',
];

function storageKeyFor(userId) {
  return `rag-qa-turns:${userId}`;
}

async function api(path, options = {}, { onUnauthorized } = {}) {
  const res = await fetch('/api' + path, {
    credentials: 'include',
    ...options,
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && onUnauthorized) {
    onUnauthorized();
    throw new Error(data.error || 'Session expired, sign in again');
  }
  if (!res.ok) throw new Error(data.error || 'Cannot reach the server');
  return data;
}

function loadTurns(userId) {
  if (!userId) return [];
  try {
    const saved = JSON.parse(localStorage.getItem(storageKeyFor(userId)) || '[]');
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

function turnsForStorage(turns) {
  return turns
    .filter(t => !t.streaming)
    .slice(-20)
    .map(t => ({
      ...t,
      sources: (t.sources || []).map(s =>
        s.text && s.text.length > 1200
          ? { ...s, text: s.text.slice(0, 1200) + '\n… [trimmed in saved history]' }
          : s
      ),
      meta: t.meta
        ? { ...t.meta, prompt: '(Prompt omitted from saved history to fit browser storage)' }
        : undefined,
    }));
}

async function streamAsk(payload, { onStatus, onSources, onMeta, onToken, onDone, onUnauthorized }) {
  const res = await fetch('/api/ask/stream', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (res.status === 401 && onUnauthorized) {
    onUnauthorized();
    throw new Error('Session expired, sign in again');
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || 'Cannot reach the server');
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const handleFrame = frame => {
    let event = 'message';
    let dataLine = '';
    for (const line of frame.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLine += line.slice(5).trim();
    }
    if (!dataLine) return;
    const data = JSON.parse(dataLine);
    if (event === 'status') onStatus?.(data.message);
    else if (event === 'sources') onSources(data);
    else if (event === 'meta') onMeta?.(data);
    else if (event === 'token') onToken(data.token);
    else if (event === 'done') onDone?.(data);
    else if (event === 'error') throw new Error(data.error || 'Streaming failed');
  };
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const frames = buffer.split('\n\n');
    buffer = frames.pop() ?? '';
    for (const frame of frames) handleFrame(frame);
  }
  if (buffer.trim()) handleFrame(buffer);
}

function providerLabel(status) {
  if (!status) return 'LLM';
  if (status.provider === 'openai-compat') return 'Cloud API';
  if (status.provider === 'anthropic') return 'Anthropic';
  return 'Ollama';
}

function PanelFallback() {
  return (
    <main className="chat" aria-busy="true" aria-label="Loading panel">
      <div className="chat-inner">
        <div className="panel-skeleton">
          <div className="skel-line skel-title" />
          <div className="skel-box skel-panel-block" />
        </div>
      </div>
    </main>
  );
}

export default function App() {
  const [user, setUser] = useState(null);
  const [authState, setAuthState] = useState('checking');
  const [mode, setMode] = useState('ask');
  const [interviewFocus, setInterviewFocus] = useState('');
  const [docs, setDocs] = useState([]);
  const [docId, setDocId] = useState('');
  const [sourceTab, setSourceTab] = useState('file');
  const [repoUrl, setRepoUrl] = useState('');
  const [repoBranch, setRepoBranch] = useState('');
  const [repoSubpath, setRepoSubpath] = useState('');
  const [question, setQuestion] = useState('');
  const [turns, setTurns] = useState([]);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [activeCite, setActiveCite] = useState('');
  const [dragging, setDragging] = useState(false);
  const [status, setStatus] = useState(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [inspectIdx, setInspectIdx] = useState(null);
  const [copied, setCopied] = useState(false);
  const sourceRefs = useRef({});
  const endRef = useRef(null);
  const fileInputRef = useRef(null);
  const questionInputRef = useRef(null);

  const selectedDoc = docs.find(d => d._id === docId);
  const isRepoSelected = selectedDoc?.sourceType === 'github';
  const uploadedFileCount = docs.filter(d => d.sourceType !== 'github').length;
  const loadedModel = status?.loaded?.[0] || null;
  const inspectedTurn = inspectIdx !== null ? turns[inspectIdx] : [...turns].reverse().find(t => t.meta);
  const starters = isRepoSelected ? REPO_STARTERS : DOC_STARTERS;

  const handleUnauthorized = useCallback(() => {
    setUser(null);
    setAuthState('signed-out');
    setDocs([]);
    setDocId('');
    setTurns([]);
    setStatus(null);
    setDrawerOpen(false);
    setSidebarOpen(false);
    setInspectIdx(null);
    setInterviewFocus('');
  }, []);

  const authApi = useCallback(
    (path, options) => api(path, options, { onUnauthorized: handleUnauthorized }),
    [handleUnauthorized]
  );
  const load = useCallback(async () => setDocs(await authApi('/documents')), [authApi]);
  const loadStatus = useCallback(async () => {
    try { setStatus(await api('/status')); } catch { setStatus(null); }
  }, []);
  const run = async (label, task) => {
    setBusy(label); setError('');
    try { await task(); } catch (e) { setError(e.message); }
    setBusy('');
  };

  // Check /api/status (always 200) before /api/auth/me to avoid expected 401 console errors on boot.
  useEffect(() => {
    let active = true;
    api('/status')
      .then(async st => {
        if (!active) return;
        setStatus(st);
        if (!st?.authenticated) {
          setUser(null);
          setAuthState('signed-out');
          return;
        }
        const data = await api('/auth/me');
        if (!active) return;
        setUser(data.user);
        setTurns(loadTurns(data.user.id));
        setAuthState('signed-in');
      })
      .catch(() => {
        if (!active) return;
        setUser(null);
        setAuthState('signed-out');
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (authState !== 'signed-in' || !user) return;
    run('', load);
    loadStatus();
    const timer = setInterval(loadStatus, 15000);
    return () => clearInterval(timer);
  }, [authState, user?.id]);

  useEffect(() => {
    const onKey = e => {
      if (e.key === 'Escape') {
        if (drawerOpen) setDrawerOpen(false);
        else if (sidebarOpen) setSidebarOpen(false);
      } else if (authState === 'signed-in' && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        questionInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [authState, drawerOpen, sidebarOpen]);

  useEffect(() => {
    if (authState !== 'signed-in' || !user) return;
    try {
      localStorage.setItem(storageKeyFor(user.id), JSON.stringify(turnsForStorage(turns)));
    } catch { /* ignore storage quota errors */ }
  }, [authState, user?.id, turns]);

  useEffect(() => {
    if (turns.length) endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [turns]);

  const handleAuthenticated = useCallback(signedInUser => {
    setUser(signedInUser);
    setTurns(loadTurns(signedInUser.id));
    setError('');
    setDocId('');
    setInspectIdx(null);
    setAuthState('signed-in');
  }, []);

  const handleLogout = useCallback(async () => {
    try {
      await api('/auth/logout', { method: 'POST' });
    } catch { /* ignore network errors during logout */ }
    setError('');
    setBusy('');
    handleUnauthorized();
  }, [handleUnauthorized]);

  const handleLogoutAll = useCallback(async () => {
    try {
      await authApi('/auth/logout-all', { method: 'POST' });
    } catch (err) {
      setError(err.message);
      return;
    }
    setError('');
    setBusy('');
    handleUnauthorized();
  }, [authApi, handleUnauthorized]);

  const selectScope = id => {
    setDocId(id);
    setSidebarOpen(false);
  };

  const jumpToSource = (turnIdx, srcIdx) => {
    const key = `${turnIdx}-${srcIdx}`;
    const el = sourceRefs.current[key];
    setActiveCite(key);
    if (el) {
      el.open = true;
      el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
    setTimeout(() => setActiveCite(curr => (curr === key ? '' : curr)), 2000);
  };

  const clearChat = () => {
    setTurns([]);
    setError('');
    setActiveCite('');
    setInspectIdx(null);
    if (user) {
      try { localStorage.removeItem(storageKeyFor(user.id)); } catch { /* ignore */ }
    }
  };

  const openInspector = idx => {
    setInspectIdx(idx);
    setDrawerOpen(true);
    loadStatus();
  };

  const copyPrompt = async text => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* ignore clipboard errors */ }
  };

  const uploadFile = file => {
    if (!file || busy) return;
    const body = new FormData();
    body.append('file', file);
    run('Indexing document', async () => {
      await authApi('/documents', { method: 'POST', body });
      await load();
    }).then(() => { if (fileInputRef.current) fileInputRef.current.value = ''; });
  };

  const onFileChange = e => uploadFile(e.target.files?.[0]);

  const onDrop = e => {
    e.preventDefault();
    setDragging(false);
    uploadFile(e.dataTransfer.files?.[0]);
  };

  const connectRepo = e => {
    e.preventDefault();
    if (!repoUrl.trim() || busy) return;
    run('Connecting repository', async () => {
      const added = await authApi('/github', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: repoUrl.trim(),
          branch: repoBranch.trim(),
          subpath: repoSubpath.trim(),
        }),
      });
      setRepoUrl('');
      setRepoBranch('');
      setRepoSubpath('');
      await load();
      if (added?._id) {
        setDocId(added._id);
        setSidebarOpen(false);
      }
    });
  };

  const remove = id => run('Removing item', async () => {
    await authApi('/documents/' + id, { method: 'DELETE' });
    if (docId === id) setDocId('');
    await load();
  });

  const submitQuestion = raw => {
    const q = raw.trim();
    if (!q || busy) return;
    const turnIdx = turns.length;
    setQuestion('');
    setBusy(isRepoSelected ? 'Fetching file tree' : 'Reading sources');
    setError('');
    setTurns(t => [...t, { question: q, answer: '', sources: [], streaming: true }]);

    streamAsk(
      { question: q, docId },
      {
        onUnauthorized: handleUnauthorized,
        onStatus: msg => {
          if (msg) setBusy(msg.replace(/…$/, '').replace(/\.$/, ''));
        },
        onSources: sources => {
          setBusy(sources.length ? 'Writing answer' : '');
          setTurns(t => t.map((item, i) => (i === turnIdx ? { ...item, sources } : item)));
        },
        onMeta: meta => {
          setTurns(t => t.map((item, i) => (i === turnIdx ? { ...item, meta } : item)));
        },
        onToken: token => {
          setTurns(t => t.map((item, i) => (i === turnIdx ? { ...item, answer: item.answer + token } : item)));
        },
        onDone: stats => {
          setTurns(t => t.map((item, i) => (i === turnIdx ? { ...item, stats, streaming: false } : item)));
        },
      }
    )
      .then(() => {
        setTurns(t => t.map((item, i) => (i === turnIdx ? { ...item, streaming: false } : item)));
        loadStatus();
      })
      .catch(err => {
        setError(err.message);
        setTurns(t => t.filter((item, i) => i !== turnIdx || item.answer));
      })
      .finally(() => setBusy(''));
  };

  const ask = e => {
    e.preventDefault();
    submitQuestion(question);
  };

  const handleAskNode = useCallback(promptText => {
    setMode('ask');
    setQuestion(promptText);
    setTimeout(() => questionInputRef.current?.focus(), 20);
  }, []);

  const handleQuizNode = useCallback(topic => {
    setInterviewFocus(topic);
    setMode('interview');
  }, []);

  if (authState === 'checking') {
    return <AuthSkeleton />;
  }

  if (authState !== 'signed-in' || !user) {
    return (
      <AuthScreen
        api={api}
        onAuthenticated={handleAuthenticated}
        IconLogo={IconLogo}
        registrationEnabled={status?.registrationEnabled !== false}
      />
    );
  }

  const modelStatusClass = status?.online
    ? (status.provider === 'ollama' ? (loadedModel ? 'is-ok' : 'is-idle') : 'is-ok')
    : 'is-offline';

  const modelStatusText = !status
    ? 'Checking model'
    : status.online
      ? status.provider === 'ollama'
        ? `${status.configuredModel} · ${loadedModel ? 'Loaded' : 'Idle'}`
        : status.configuredModel
      : `${providerLabel(status)} ${status.provider === 'ollama' ? 'offline' : 'key missing'}`;

  return (
    <div className="layout">
      <Sidebar
        sidebarOpen={sidebarOpen}
        setSidebarOpen={setSidebarOpen}
        sourceTab={sourceTab}
        setSourceTab={setSourceTab}
        dragging={dragging}
        setDragging={setDragging}
        onDrop={onDrop}
        fileInputRef={fileInputRef}
        onFileChange={onFileChange}
        busy={busy}
        repoUrl={repoUrl}
        setRepoUrl={setRepoUrl}
        repoBranch={repoBranch}
        setRepoBranch={setRepoBranch}
        repoSubpath={repoSubpath}
        setRepoSubpath={setRepoSubpath}
        connectRepo={connectRepo}
        docs={docs}
        docId={docId}
        selectScope={selectScope}
        uploadedFileCount={uploadedFileCount}
        remove={remove}
        user={user}
        handleLogout={handleLogout}
      />

      <div className="workspace">
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="icon-btn menu-btn"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open library"
              aria-expanded={sidebarOpen}
            >
              <IconPanelLeft />
            </button>
            <div className="topbar-scope">
              <span className="topbar-label">{isRepoSelected ? 'Repository' : 'Scope'}</span>
              <span className="topbar-sep" aria-hidden="true">/</span>
              <span className="scope-value" title={selectedDoc ? selectedDoc.name : 'All uploaded files'}>
                {selectedDoc
                  ? isRepoSelected
                    ? `${selectedDoc.name} (${selectedDoc.branch})`
                    : selectedDoc.name
                  : `All uploaded files (${uploadedFileCount})`}
              </span>
            </div>
          </div>

          <div className="topbar-actions">
            <div className="source-tabs topbar-mode" role="tablist" aria-label="Workspace mode">
              {['ask', 'interview', 'explain'].map(id => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={mode === id}
                  className={`source-tab ${mode === id ? 'active' : ''}`}
                  disabled={!!busy}
                  onClick={() => setMode(id)}
                >
                  {id[0].toUpperCase() + id.slice(1)}
                </button>
              ))}
            </div>
            <button
              type="button"
              className={`model-btn ${modelStatusClass}`}
              onClick={() => openInspector(null)}
              title="Open pipeline inspector"
            >
              <span className="status-dot" aria-hidden="true" />
              <span className="model-btn-text">{modelStatusText}</span>
            </button>
            {mode === 'ask' && turns.length > 0 && (
              <button type="button" className="btn-secondary" onClick={clearChat} disabled={!!busy}>
                Clear
              </button>
            )}
          </div>
        </header>

        {mode === 'interview' ? (
          <ErrorBoundary key="interview">
            <Suspense fallback={<PanelFallback />}>
              <InterviewPanel
                userId={user.id}
                initialFocus={interviewFocus}
                selectedDoc={selectedDoc}
                isRepoSelected={isRepoSelected}
                uploadedFileCount={uploadedFileCount}
                authApi={authApi}
                busy={busy}
                setBusy={setBusy}
                setError={setError}
                error={error}
                IconExternal={IconExternal}
                IconChevronDown={IconChevronDown}
                IconArrowRight={IconArrowRight}
                IconClose={IconClose}
              />
            </Suspense>
          </ErrorBoundary>
        ) : mode === 'explain' ? (
          <ErrorBoundary key="explain">
            <Suspense fallback={<PanelFallback />}>
              <ExplainPanel
                userId={user.id}
                selectedDoc={selectedDoc}
                isRepoSelected={isRepoSelected}
                uploadedFileCount={uploadedFileCount}
                authApi={authApi}
                busy={busy}
                setBusy={setBusy}
                setError={setError}
                error={error}
                onAskNode={handleAskNode}
                onQuizNode={handleQuizNode}
                IconExternal={IconExternal}
                IconChevronDown={IconChevronDown}
                IconArrowRight={IconArrowRight}
                IconClose={IconClose}
                IconCopy={IconCopy}
                IconCheck={IconCheck}
              />
            </Suspense>
          </ErrorBoundary>
        ) : (
          <AskPanel
            turns={turns}
            starters={starters}
            isRepoSelected={isRepoSelected}
            selectedDoc={selectedDoc}
            uploadedFileCount={uploadedFileCount}
            busy={busy}
            submitQuestion={submitQuestion}
            openInspector={openInspector}
            activeCite={activeCite}
            sourceRefs={sourceRefs}
            jumpToSource={jumpToSource}
            endRef={endRef}
            error={error}
            setError={setError}
            questionInputRef={questionInputRef}
            question={question}
            setQuestion={setQuestion}
            ask={ask}
          />
        )}
      </div>

      {drawerOpen && (
        <InspectorDrawer
          onClose={() => setDrawerOpen(false)}
          status={status}
          loadStatus={loadStatus}
          loadedModel={loadedModel}
          inspectedTurn={inspectedTurn}
          copied={copied}
          copyPrompt={copyPrompt}
          user={user}
          authApi={authApi}
          handleLogoutAll={handleLogoutAll}
        />
      )}
    </div>
  );
}
