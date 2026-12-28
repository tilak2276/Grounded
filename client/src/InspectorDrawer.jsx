import { useState } from 'react';
import { IconActivity, IconCheck, IconClose, IconCopy, IconRefresh } from './icons.jsx';

function formatBytes(bytes = 0) {
  if (!bytes) return '0 B';
  const gb = bytes / (1024 ** 3);
  if (gb >= 1) return `${gb.toFixed(2)} GB`;
  return `${Math.round(bytes / (1024 ** 2))} MB`;
}

function formatMs(ms = 0) {
  if (!ms) return '0 ms';
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${ms} ms`;
}

function providerLabel(status) {
  if (!status) return 'LLM';
  if (status.provider === 'openai-compat') return 'Cloud API';
  if (status.provider === 'anthropic') return 'Anthropic';
  return 'Ollama';
}

export default function InspectorDrawer({
  onClose,
  status,
  loadStatus,
  loadedModel,
  inspectedTurn,
  copied,
  copyPrompt,
  user,
  authApi,
  handleLogoutAll,
}) {
  const [showPwForm, setShowPwForm] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [pwBusy, setPwBusy] = useState(false);
  const [pwMessage, setPwMessage] = useState('');
  const [pwError, setPwError] = useState('');

  const submitPasswordChange = async e => {
    e.preventDefault();
    if (pwBusy) return;
    setPwMessage('');
    setPwError('');
    if (newPassword.length < 8) {
      setPwError('New password must be at least 8 characters');
      return;
    }
    setPwBusy(true);
    try {
      await authApi('/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setPwMessage('Password updated. Other devices were signed out.');
      setShowPwForm(false);
    } catch (err) {
      setPwError(err.message);
    } finally {
      setPwBusy(false);
    }
  };

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside className="drawer" onClick={e => e.stopPropagation()} aria-label="Pipeline Inspector">
        <div className="drawer-head">
          <div className="drawer-title">
            <IconActivity />
            <h3>Pipeline inspector</h3>
          </div>
          <div className="drawer-head-actions">
            <button type="button" className="icon-btn" onClick={loadStatus} title="Refresh status" aria-label="Refresh status">
              <IconRefresh />
            </button>
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close inspector">
              <IconClose />
            </button>
          </div>
        </div>

        <div className="drawer-body">
          <section className="insp-section">
            <div className="insp-label">Model and runtime</div>
            <div className="kv-grid">
              <div className="kv-card">
                <span>{providerLabel(status)}</span>
                <strong className={status?.online ? 'ok-text' : 'err-text'}>
                  {status?.online ? 'Ready' : status?.provider === 'ollama' ? 'Offline' : 'Missing key'}
                </strong>
              </div>
              <div className="kv-card">
                <span>Database</span>
                <strong className={status?.db === 'connected' ? 'ok-text' : 'err-text'}>
                  {status?.db === 'connected' ? 'Connected' : 'Disconnected'}
                </strong>
              </div>
              <div className="kv-card">
                <span>Doc retrieval</span>
                <strong>{status?.retrievalMode === 'atlas-vector-search' ? '$vectorSearch' : 'Local cosine'}</strong>
              </div>
              <div className="kv-card">
                <span>GitHub limit</span>
                <strong>{status?.githubTokenConfigured ? '5,000/hr' : '60/hr'}</strong>
              </div>
            </div>

            {loadedModel ? (
              <div className="loaded-card">
                <div className="loaded-head">
                  <strong>{loadedModel.name}</strong>
                  <span className="anchor-tag">{loadedModel.sizeVramBytes > 0 ? 'GPU' : 'CPU'}</span>
                </div>
                <div className="loaded-grid">
                  <span>Memory</span><span>{formatBytes(loadedModel.sizeBytes)}</span>
                  <span>Params</span><span>{loadedModel.params || '—'}</span>
                  <span>Quant</span><span>{loadedModel.quantization || '—'}</span>
                  <span>Context</span><span>{loadedModel.contextLength ?? '—'} tokens</span>
                  <span>Runner</span><span>{loadedModel.runner || '—'}</span>
                  <span>Unloads</span><span>{loadedModel.expiresAt ? new Date(loadedModel.expiresAt).toLocaleTimeString() : '—'}</span>
                </div>
              </div>
            ) : (
              <p className="insp-muted">
                {status?.provider === 'openai-compat'
                  ? status.online
                    ? `Using cloud model ${status.configuredModel} via ${status.baseUrl}`
                    : status.hint || 'Set LLM_API_KEY in server/.env to enable cloud answers'
                  : status?.provider === 'anthropic'
                    ? status.online
                      ? `Using Anthropic model ${status.configuredModel}`
                      : status.hint || 'Set ANTHROPIC_API_KEY in server/.env to enable Claude'
                    : status?.online
                      ? `${status.configuredModel} is currently idle and unloaded from memory`
                      : 'Cannot reach Ollama on http://127.0.0.1:11434'}
              </p>
            )}

            {status?.installed?.length > 0 && (
              <div className="installed-list">
                <span className="insp-sublabel">Installed models</span>
                <div className="installed-items">
                  {status.installed.map(m => (
                    <span className="anchor-tag" key={m.name}>{m.name} ({formatBytes(m.sizeBytes)})</span>
                  ))}
                </div>
              </div>
            )}
          </section>

          <section className="insp-section">
            <div className="insp-label-row">
              <span className="insp-label">
                {inspectedTurn ? 'Selected query telemetry' : 'Query telemetry'}
              </span>
              {inspectedTurn?.meta?.prompt && (
                <button
                  type="button"
                  className="btn-secondary btn-xs"
                  onClick={() => copyPrompt(`SYSTEM:\n${inspectedTurn.meta.system}\n\nUSER:\n${inspectedTurn.meta.prompt}`)}
                >
                  {copied ? <IconCheck /> : <IconCopy />}
                  <span>{copied ? 'Copied' : 'Copy prompt'}</span>
                </button>
              )}
            </div>

            {!inspectedTurn?.meta ? (
              <p className="insp-muted">
                Ask a question to inspect token speed, latency, and the exact prompt sent to {providerLabel(status)}.
              </p>
            ) : (
              <>
                <div className="kv-grid">
                  <div className="kv-card">
                    <span>Speed</span>
                    <strong>{inspectedTurn.stats?.tokensPerSec != null ? `${inspectedTurn.stats.tokensPerSec} tok/s` : '—'}</strong>
                  </div>
                  <div className="kv-card">
                    <span>Total time</span>
                    <strong>{inspectedTurn.stats?.totalMs ? formatMs(inspectedTurn.stats.totalMs) : '—'}</strong>
                  </div>
                  <div className="kv-card">
                    <span>Prompt tokens</span>
                    <strong>{inspectedTurn.stats?.promptTokens ?? 0}</strong>
                  </div>
                  <div className="kv-card">
                    <span>Output tokens</span>
                    <strong>{inspectedTurn.stats?.evalTokens ?? 0}</strong>
                  </div>
                </div>

                <div className="prompt-block">
                  <div className="prompt-title">System prompt</div>
                  <pre>{inspectedTurn.meta.system}</pre>
                </div>
                <div className="prompt-block">
                  <div className="prompt-title">User prompt sent to {inspectedTurn.meta.model}</div>
                  <pre>{inspectedTurn.meta.prompt}</pre>
                </div>
              </>
            )}
          </section>

          <section className="insp-section">
            <div className="insp-label">Account &amp; sessions</div>
            <div className="loaded-card">
              <div className="loaded-head">
                <span className="account-email" title={user.email}>{user.email}</span>
                <div className="drawer-head-actions">
                  <button
                    type="button"
                    className="btn-secondary btn-xs"
                    onClick={() => { setShowPwForm(v => !v); setPwError(''); setPwMessage(''); }}
                  >
                    {showPwForm ? 'Cancel' : 'Change password'}
                  </button>
                  <button type="button" className="btn-secondary btn-xs" onClick={handleLogoutAll}>
                    Sign out all
                  </button>
                </div>
              </div>

              {pwMessage && <span className="field-hint ok-text">{pwMessage}</span>}
              {pwError && <span className="field-hint err-text" role="alert">{pwError}</span>}

              {showPwForm && (
                <form className="pw-change-form" onSubmit={submitPasswordChange}>
                  <input
                    type="password"
                    className="field-input"
                    aria-label="Current password"
                    placeholder="Current password"
                    autoComplete="current-password"
                    required
                    value={currentPassword}
                    onChange={e => setCurrentPassword(e.target.value)}
                    disabled={pwBusy}
                  />
                  <input
                    type="password"
                    className="field-input"
                    aria-label="New password"
                    placeholder="New password (8+ chars)"
                    autoComplete="new-password"
                    required
                    minLength={8}
                    maxLength={200}
                    value={newPassword}
                    onChange={e => setNewPassword(e.target.value)}
                    disabled={pwBusy}
                  />
                  <button type="submit" className="btn-primary btn-xs" disabled={pwBusy}>
                    {pwBusy ? 'Updating' : 'Update password'}
                  </button>
                </form>
              )}
            </div>
          </section>
        </div>
      </aside>
    </div>
  );
}
