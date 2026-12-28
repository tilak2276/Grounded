import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { SESSION_COOKIE_NAME } from './auth.js';

process.env.CLIENT_ORIGIN = 'https://app.example.com/';
process.env.LLM_PROVIDER = 'openai-compat';
process.env.LLM_API_KEY = 'test-key';
process.env.LLM_BASE_URL = 'https://llm.invalid/v1';

const { app, User, Session, Doc, Chunk, InterviewSession } = await import('./index.js');

const USER_ID = new mongoose.Types.ObjectId();
const DOC_ID = new mongoose.Types.ObjectId();
const INT_SESSION_ID = new mongoose.Types.ObjectId();
const AUTH_COOKIE = `${SESSION_COOKIE_NAME}=test-session-token`;

function startServer() {
  return new Promise(resolve => {
    const server = app.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

function stubAuth(t) {
  t.mock.method(Session, 'findOne', () => ({
    lean: async () => ({ userId: USER_ID, expiresAt: new Date(Date.now() + 60_000) }),
  }));
  t.mock.method(User, 'findById', () => ({
    lean: async () => ({ _id: USER_ID, email: 'ada@example.com', name: 'Ada' }),
  }));
}

test('CORS accepts origin without trailing slash when CLIENT_ORIGIN has one', async () => {
  const { server, baseUrl } = await startServer();
  try {
    const res = await fetch(`${baseUrl}/api/status`, {
      headers: { Origin: 'https://app.example.com' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('access-control-allow-origin'), 'https://app.example.com');
  } finally {
    server.close();
  }
});

test('DELETE /api/documents/:id returns 404 for unowned doc and deletes chunks before doc', async t => {
  stubAuth(t);
  const ops = [];
  t.mock.method(Doc, 'findOne', async ({ _id, userId }) => {
    if (String(_id) === String(DOC_ID) && String(userId) === String(USER_ID)) {
      return { _id: DOC_ID, userId: USER_ID };
    }
    return null;
  });
  t.mock.method(Chunk, 'deleteMany', async () => {
    ops.push('chunks');
    return { deletedCount: 2 };
  });
  t.mock.method(Doc, 'deleteOne', async () => {
    ops.push('doc');
    return { deletedCount: 1 };
  });

  const { server, baseUrl } = await startServer();
  try {
    const otherId = new mongoose.Types.ObjectId();
    const missing = await fetch(`${baseUrl}/api/documents/${otherId}`, {
      method: 'DELETE',
      headers: { Cookie: AUTH_COOKIE },
    });
    assert.equal(missing.status, 404);
    assert.deepEqual(ops, []);

    const ok = await fetch(`${baseUrl}/api/documents/${DOC_ID}`, {
      method: 'DELETE',
      headers: { Cookie: AUTH_COOKIE },
    });
    assert.equal(ok.status, 204);
    assert.deepEqual(ops, ['chunks', 'doc']);
  } finally {
    server.close();
  }
});

test('POST /api/interview/next returns 404 for unowned sessionId instead of trusting client sources', async t => {
  stubAuth(t);
  t.mock.method(InterviewSession, 'findOne', async () => null);

  const { server, baseUrl } = await startServer();
  try {
    const otherId = new mongoose.Types.ObjectId();
    const res = await fetch(`${baseUrl}/api/interview/next`, {
      method: 'POST',
      headers: {
        Cookie: AUTH_COOKIE,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        sessionId: String(otherId),
        sources: [{ name: 'spoof.txt', text: 'fake content' }],
      }),
    });
    assert.equal(res.status, 404);
  } finally {
    server.close();
  }
});

test('POST /api/interview/evaluate loads sources from server session, rejects spoofed/long inputs, and returns 502 on unparseable LLM output', async t => {
  stubAuth(t);
  let capturedPrompt = '';
  let llmReply = JSON.stringify({
    score: 8,
    verdict: 'Strong',
    feedback: 'Good explanation [1].',
    covered: ['Covered key flow'],
    missed: [],
    idealAnswer: 'Reference answer [1].',
    sourceIndices: [1],
  });
  t.mock.method(InterviewSession, 'findOne', async ({ _id, userId }) => {
    if (String(_id) === String(INT_SESSION_ID) && String(userId) === String(USER_ID)) {
      return {
        _id: INT_SESSION_ID,
        userId: USER_ID,
        scopeName: 'org/repo',
        isRepo: true,
        difficulty: 'senior',
        sources: [{ name: 'src/server.js', isCode: true, startLine: 1, endLine: 2, text: 'TRUSTED_SERVER_CODE' }],
      };
    }
    return null;
  });
  const realFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (String(url).startsWith('https://llm.invalid/')) {
      const parsed = JSON.parse(init.body);
      capturedPrompt = parsed.messages.map(m => m.content).join('\n');
      return new Response(JSON.stringify({
        choices: [{ message: { content: llmReply } }],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return realFetch(url, init);
  });

  const { server, baseUrl } = await startServer();
  try {
    const okRes = await fetch(`${baseUrl}/api/interview/evaluate`, {
      method: 'POST',
      headers: { Cookie: AUTH_COOKIE, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: String(INT_SESSION_ID),
        question: 'How does the app work?',
        userAnswer: 'It routes requests through Express.',
        sources: [{ name: 'evil.txt', text: 'SPOOFED_CLIENT_TEXT' }],
      }),
    });
    assert.equal(okRes.status, 200);
    assert.match(capturedPrompt, /TRUSTED_SERVER_CODE/);
    assert.doesNotMatch(capturedPrompt, /SPOOFED_CLIENT_TEXT/);
    const okData = await okRes.json();
    assert.equal(okData.evaluation.score, 8);

    const tooLong = await fetch(`${baseUrl}/api/interview/evaluate`, {
      method: 'POST',
      headers: { Cookie: AUTH_COOKIE, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: String(INT_SESSION_ID),
        question: 'How does it work?',
        userAnswer: 'x'.repeat(4001),
      }),
    });
    assert.equal(tooLong.status, 400);

    const missing = await fetch(`${baseUrl}/api/interview/evaluate`, {
      method: 'POST',
      headers: { Cookie: AUTH_COOKIE, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: String(new mongoose.Types.ObjectId()),
        question: 'How does it work?',
        userAnswer: 'Answer',
      }),
    });
    assert.equal(missing.status, 404);

    llmReply = 'Sorry, I cannot grade that as JSON.';
    const badLlm = await fetch(`${baseUrl}/api/interview/evaluate`, {
      method: 'POST',
      headers: { Cookie: AUTH_COOKIE, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: String(INT_SESSION_ID),
        question: 'How does it work?',
        userAnswer: 'Answer',
      }),
    });
    assert.equal(badLlm.status, 502);
  } finally {
    server.close();
  }
});

test('POST /api/ask rejects oversized questions and /api/ask/stream hides internal 500 errors', async t => {
  stubAuth(t);
  t.mock.method(Doc, 'findOne', () => ({
    lean: async () => {
      throw new Error('secret database password leaked');
    },
  }));

  const { server, baseUrl } = await startServer();
  try {
    const longRes = await fetch(`${baseUrl}/api/ask`, {
      method: 'POST',
      headers: { Cookie: AUTH_COOKIE, 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'q'.repeat(2001) }),
    });
    assert.equal(longRes.status, 400);

    t.mock.method(Chunk, 'countDocuments', async () => {
      throw new Error('mongodb://internal-secret:27017 boom');
    });
    const streamRes = await fetch(`${baseUrl}/api/ask/stream`, {
      method: 'POST',
      headers: { Cookie: AUTH_COOKIE, 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'hello?' }),
    });
    assert.equal(streamRes.status, 200);
    const body = await streamRes.text();
    assert.match(body, /event: error/);
    assert.match(body, /Internal server error/);
    assert.doesNotMatch(body, /internal-secret/);
  } finally {
    server.close();
  }
});

test('unexpected 500 errors hide internal error messages', async t => {
  stubAuth(t);
  t.mock.method(Doc, 'find', () => {
    throw new Error('mongodb://secret-host:27017 connection lost');
  });

  const { server, baseUrl } = await startServer();
  try {
    const res = await fetch(`${baseUrl}/api/documents`, {
      headers: { Cookie: AUTH_COOKIE },
    });
    assert.equal(res.status, 500);
    const data = await res.json();
    assert.equal(data.error, 'Internal server error');
  } finally {
    server.close();
  }
});

test('POST /api/explain/diagram retries once on invalid diagram, labels coverage, and returns 502 if both fail', async t => {
  stubAuth(t);
  t.mock.method(Doc, 'findOne', () => ({ lean: async () => null }));
  t.mock.method(Chunk, 'find', () => ({
    select() { return this; },
    sort() { return this; },
    lean: async () => [
      { name: 'guide.pdf', page: 1, text: 'Step one starts ingestion.' },
      { name: 'guide.pdf', page: 4, text: 'Step two stores vectors.' },
    ],
  }));

  let callCount = 0;
  let llmMode = 'repair';
  const realFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (String(url).startsWith('https://llm.invalid/')) {
      callCount += 1;
      const content = llmMode === 'repair' && callCount === 2
        ? JSON.stringify({
            title: 'Ingestion Pipeline',
            summary: 'Shows ingest [1] and storage [2].',
            mermaid: 'flowchart LR\n  A["Ingest"] --> B["Vectors"]',
            nodes: [
              { id: 'A', label: 'Ingest', description: 'Starts ingestion [1]', sourceIndex: 1 },
              { id: 'B', label: 'Vectors', description: 'Stores vectors [2]', sourceIndex: 2 },
            ],
          })
        : JSON.stringify({
            title: 'Broken',
            mermaid: 'flowchart LR\n  A["Broken"] --> B["MissingIdx"]',
            nodes: [
              { id: 'A', label: 'Broken', sourceIndex: 1 },
              { id: 'B', label: 'MissingIdx' }, // missing sourceIndex -> must NOT default to [1]
            ],
          });
      return new Response(JSON.stringify({
        choices: [{ message: { content } }],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return realFetch(url, init);
  });

  const { server, baseUrl } = await startServer();
  try {
    const okRes = await fetch(`${baseUrl}/api/explain/diagram`, {
      method: 'POST',
      headers: { Cookie: AUTH_COOKIE, 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'flow', focus: 'ingestion' }),
    });
    assert.equal(okRes.status, 200);
    assert.equal(callCount, 2);
    const data = await okRes.json();
    assert.equal(data.retried, true);
    assert.equal(data.coverage.label, 'Covers guide.pdf (p. 1, 4)');
    assert.equal(data.diagram.nodes[1].sourceIndex, 2);

    callCount = 0;
    llmMode = 'always-bad';
    const failRes = await fetch(`${baseUrl}/api/explain/diagram`, {
      method: 'POST',
      headers: { Cookie: AUTH_COOKIE, 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'auto' }),
    });
    assert.equal(failRes.status, 502);
    assert.equal(callCount, 2);

    const tooLong = await fetch(`${baseUrl}/api/explain/diagram`, {
      method: 'POST',
      headers: { Cookie: AUTH_COOKIE, 'Content-Type': 'application/json' },
      body: JSON.stringify({ focus: 'f'.repeat(201) }),
    });
    assert.equal(tooLong.status, 400);
  } finally {
    server.close();
  }
});

test('POST /api/auth/logout-all revokes all user sessions and clears cookie', async t => {
  stubAuth(t);
  let deletedFilter = null;
  t.mock.method(Session, 'deleteMany', async filter => {
    deletedFilter = filter;
    return { deletedCount: 3 };
  });

  const { server, baseUrl } = await startServer();
  try {
    const res = await fetch(`${baseUrl}/api/auth/logout-all`, {
      method: 'POST',
      headers: { Cookie: AUTH_COOKIE },
    });
    assert.equal(res.status, 204);
    assert.equal(String(deletedFilter?.userId), String(USER_ID));
    assert.match(res.headers.get('set-cookie') || '', /sq_session=;/);
  } finally {
    server.close();
  }
});

test('POST /api/auth/register respects ALLOW_REGISTRATION=false', async () => {
  const prev = process.env.ALLOW_REGISTRATION;
  process.env.ALLOW_REGISTRATION = 'false';
  const { server, baseUrl } = await startServer();
  try {
    const res = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'new@example.com', password: 'strongpassword' }),
    });
    assert.equal(res.status, 403);
  } finally {
    if (prev === undefined) delete process.env.ALLOW_REGISTRATION;
    else process.env.ALLOW_REGISTRATION = prev;
    server.close();
  }
});

test('POST /api/auth/change-password verifies current password and revokes other sessions', async t => {
  stubAuth(t);
  const { hashPassword } = await import('./auth.js');
  const currentHash = await hashPassword('oldpassword1');
  let savedHash = '';
  let revokedFilter = null;
  const userDoc = {
    _id: USER_ID,
    email: 'ada@example.com',
    name: 'Ada',
    passwordHash: currentHash,
    async save() { savedHash = this.passwordHash; },
  };
  t.mock.method(User, 'findById', () => {
    const p = Promise.resolve(userDoc);
    p.lean = async () => userDoc;
    return p;
  });
  t.mock.method(Session, 'deleteMany', async filter => {
    revokedFilter = filter;
    return { deletedCount: 2 };
  });

  const { server, baseUrl } = await startServer();
  try {
    const wrong = await fetch(`${baseUrl}/api/auth/change-password`, {
      method: 'POST',
      headers: { Cookie: AUTH_COOKIE, 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPassword: 'wrongpassword', newPassword: 'newpassword2' }),
    });
    assert.equal(wrong.status, 401);

    const ok = await fetch(`${baseUrl}/api/auth/change-password`, {
      method: 'POST',
      headers: { Cookie: AUTH_COOKIE, 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPassword: 'oldpassword1', newPassword: 'newpassword2' }),
    });
    assert.equal(ok.status, 204);
    assert.ok(savedHash && savedHash !== currentHash);
    assert.equal(String(revokedFilter?.userId), String(USER_ID));
    assert.ok(revokedFilter?.tokenHash?.$ne);
  } finally {
    server.close();
  }
});
