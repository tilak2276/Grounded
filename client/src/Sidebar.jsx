import {
  IconClose,
  IconFileText,
  IconGitBranch,
  IconLayers,
  IconLogo,
  IconLogOut,
  IconTrash,
  IconUpload,
} from './icons.jsx';

function fileExt(name = '') {
  const m = name.match(/\.([a-z0-9]+)$/i);
  return m ? m[1].toUpperCase() : 'DOC';
}

export default function Sidebar({
  sidebarOpen,
  setSidebarOpen,
  sourceTab,
  setSourceTab,
  dragging,
  setDragging,
  onDrop,
  fileInputRef,
  onFileChange,
  busy,
  repoUrl,
  setRepoUrl,
  repoBranch,
  setRepoBranch,
  repoSubpath,
  setRepoSubpath,
  connectRepo,
  docs,
  docId,
  selectScope,
  uploadedFileCount,
  remove,
  user,
  handleLogout,
}) {
  return (
    <>
      {sidebarOpen && (
        <div
          className="sidebar-backdrop"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      <aside className={`sidebar ${sidebarOpen ? 'open' : ''}`} aria-label="Source library">
        <div className="brand-row">
          <div className="brand">
            <span className="brand-mark"><IconLogo /></span>
            <div className="brand-text">
              <h1>Grounded</h1>
              <span className="brand-sub">Docs, Repos &amp; Interviews</span>
            </div>
          </div>
          <button
            type="button"
            className="icon-btn sidebar-close"
            onClick={() => setSidebarOpen(false)}
            aria-label="Close library"
          >
            <IconClose />
          </button>
        </div>

        <div className="ingest-panel">
          <div className="source-tabs" role="tablist" aria-label="Add source">
            <button
              type="button"
              role="tab"
              aria-selected={sourceTab === 'file'}
              className={`source-tab ${sourceTab === 'file' ? 'active' : ''}`}
              onClick={() => setSourceTab('file')}
            >
              <IconUpload />
              <span>Upload</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={sourceTab === 'github'}
              className={`source-tab ${sourceTab === 'github' ? 'active' : ''}`}
              onClick={() => setSourceTab('github')}
            >
              <IconGitBranch />
              <span>GitHub</span>
            </button>
          </div>

          {sourceTab === 'file' ? (
            <label
              className={`dropzone ${dragging ? 'dragging' : ''} ${busy ? 'disabled' : ''}`}
              onDragOver={e => { e.preventDefault(); if (!busy) setDragging(true); }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.txt,.md"
                onChange={onFileChange}
                disabled={!!busy}
              />
              <span className="dropzone-icon"><IconUpload /></span>
              <span className="dropzone-title">Drop file or browse</span>
              <span className="dropzone-hint">PDF, TXT, MD up to 10 MB</span>
            </label>
          ) : (
            <form className="gh-form" onSubmit={connectRepo}>
              <input
                type="text"
                className="field-input"
                aria-label="GitHub repository URL"
                placeholder="github.com/owner/repo"
                value={repoUrl}
                onChange={e => setRepoUrl(e.target.value)}
                disabled={!!busy}
              />
              <div className="gh-row">
                <input
                  type="text"
                  className="field-input"
                  aria-label="Branch (optional)"
                  placeholder="Branch"
                  value={repoBranch}
                  onChange={e => setRepoBranch(e.target.value)}
                  disabled={!!busy}
                />
                <input
                  type="text"
                  className="field-input"
                  aria-label="Subpath (optional)"
                  placeholder="Subpath"
                  value={repoSubpath}
                  onChange={e => setRepoSubpath(e.target.value)}
                  disabled={!!busy}
                />
              </div>
              <button type="submit" className="btn-primary btn-block" disabled={!!busy || !repoUrl.trim()}>
                Connect repository
              </button>
              <span className="gh-hint">Reads public repos via GitHub API</span>
            </form>
          )}
        </div>

        <nav className="sidebar-section" aria-label="Library">
          <div className="section-label">
            <span>Library</span>
            <span className="count-meta">{docs.length}</span>
          </div>

          <button
            type="button"
            className={`scope-btn ${docId ? '' : 'active'}`}
            onClick={() => selectScope('')}
          >
            <span className="nav-icon"><IconLayers /></span>
            <span className="scope-name">All uploaded files</span>
            <span className="scope-count">{uploadedFileCount}</span>
          </button>

          <div className="doc-list">
            {docs.map(d => {
              const isRepo = d.sourceType === 'github';
              const ext = isRepo ? 'repo' : fileExt(d.name);
              const active = docId === d._id;
              return (
                <div className={`doc-item ${active ? 'active' : ''}`} key={d._id}>
                  <button type="button" className="doc-select" onClick={() => selectScope(d._id)}>
                    <span className="nav-icon">
                      {isRepo ? <IconGitBranch /> : <IconFileText />}
                    </span>
                    <span className="doc-meta">
                      <span className="doc-name" title={d.name}>{d.name}</span>
                      <span className="doc-sub">
                        {isRepo ? (
                          <>
                            <span className="live-dot" aria-hidden="true" />
                            <span>{d.fileCount || 0} files · {d.branch || 'main'}</span>
                          </>
                        ) : (
                          <span>{ext} · {d.chunks} chunk{d.chunks === 1 ? '' : 's'}</span>
                        )}
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    className="doc-delete"
                    aria-label={'Delete ' + d.name}
                    title={isRepo ? 'Disconnect repository' : 'Delete document'}
                    onClick={() => remove(d._id)}
                    disabled={!!busy}
                  >
                    <IconTrash />
                  </button>
                </div>
              );
            })}
            {docs.length === 0 && (
              <p className="lib-empty">Upload a file or connect a public GitHub repo</p>
            )}
          </div>
        </nav>

        <div className="sidebar-footer">
          <div className="account-row">
            {busy ? (
              <div className="footer-status" role="status">
                <span className="status-dot is-busy" aria-hidden="true" />
                <span className="status-text">{busy}</span>
              </div>
            ) : (
              <div className="account-meta">
                <span className="account-name" title={user.email}>{user.name || user.email}</span>
                {user.name && <span className="account-email" title={user.email}>{user.email}</span>}
              </div>
            )}
            <button
              type="button"
              className="icon-btn"
              onClick={handleLogout}
              title="Sign out"
              aria-label="Sign out"
            >
              <IconLogOut />
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}
