import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { SESSION_COOKIE_NAME } from './auth.js';

process.env.CLIENT_ORIGIN = 'https://app.example.com/';
process.env.LLM_PROVIDER = 'openai-compat';
process.env.LLM_API_KEY = 'test-key';
process.env.LLM_BASE_URL = 'https://llm.invalid/v1';

const { app, User, Session, Doc, Chunk } = await import('./index.js');

const USER_ID = new mongoose.Types.ObjectId();
const DOC_ID = new mongoose.Types.ObjectId();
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

test('POST /api/interview/next returns 404 for unowned docId instead of trusting client sources', async t => {
  stubAuth(t);
  t.mock.method(Doc, 'findOne', () => ({ lean: async () => null }));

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
        docId: String(otherId),
        isRepo: false,
        sources: [{ name: 'spoof.txt', text: 'fake content' }],
      }),
    });
    assert.equal(res.status, 404);
  } finally {
    server.close();
  }
});

test('POST /api/interview/evaluate accepts >100KB GitHub source payloads', async t => {
  stubAuth(t);
  const realFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (String(url).startsWith('https://llm.invalid/')) {
      return new Response(JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({
              score: 8,
              verdict: 'Strong',
              feedback: 'Good explanation [1].',
              covered: ['Covered key flow'],
              missed: [],
              idealAnswer: 'Reference answer [1].',
              sourceIndices: [1],
            }),
          },
        }],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return realFetch(url, init);
  });

  const bigSources = Array.from({ length: 10 }, (_, i) => ({
    name: `src/file${i}.js`,
    isCode: true,
    startLine: 1,
    endLine: 400,
    text: `// file ${i}\n`.repeat(1100), // >100 KB total once JSON-encoded
  }));

  const { server, baseUrl } = await startServer();
  try {
    const body = JSON.stringify({
      question: 'How does the app work?',
      userAnswer: 'It routes requests through Express.',
      sources: bigSources,
      isRepo: true,
    });
    assert.ok(Buffer.byteLength(body, 'utf8') > 100 * 1024);

    const res = await fetch(`${baseUrl}/api/interview/evaluate`, {
      method: 'POST',
      headers: {
        Cookie: AUTH_COOKIE,
        'Content-Type': 'application/json',
      },
      body,
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.evaluation.score, 8);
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
