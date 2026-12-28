import test from 'node:test';
import assert from 'node:assert/strict';
import { extractPages, chunkText, chunkPages, topK, buildOpenAICompatUrl } from './rag.js';
import {
  parseGitHubUrl,
  fetchRepoMeta,
  resolveBranchAndSubpath,
  filterRepoFiles,
  scorePathMatch,
  selectRelevantFiles,
  formatFileSources,
  extractRepoImportEdges,
  buildRepoPrompt,
} from './github.js';

function makeMultiPagePdf(pageTexts) {
  const kids = [];
  const objects = [];
  // 1: Catalog, 2: Pages, 3: Font
  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  let nextId = 4;
  const pageObjs = [];
  for (const text of pageTexts) {
    const pageId = nextId++;
    const contentId = nextId++;
    kids.push(`${pageId} 0 R`);
    const escaped = text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
    const stream = `BT /F1 12 Tf 72 720 Td (${escaped}) Tj ET\n`;
    pageObjs.push(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${contentId} 0 R /Resources << /Font << /F1 3 0 R >> >> >>\nendobj\n`
    );
    pageObjs.push(
      `${contentId} 0 obj\n<< /Length ${Buffer.byteLength(stream, 'utf8')} >>\nstream\n${stream}endstream\nendobj\n`
    );
  }
  objects.push(`2 0 obj\n<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pageTexts.length} >>\nendobj\n`);
  objects.push('3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n');
  objects.push(...pageObjs);

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }
  const xrefPos = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(pdf, 'utf8');
}

test('chunkText returns [] for empty or whitespace text', () => {
  assert.deepEqual(chunkText(''), []);
  assert.deepEqual(chunkText('  \n\t  '), []);
});

test('chunkText collapses whitespace for short text', () => {
  assert.deepEqual(chunkText('Hello   world\nfrom  RAG'), ['Hello world from RAG']);
});

test('chunkText overlaps and aligns subsequent chunk starts to word boundaries', () => {
  const words = Array.from({ length: 220 }, (_, i) => `token${i}`);
  const chunks = chunkText(words.join(' '), 800, 150);
  assert.ok(chunks.length >= 2);
  for (let i = 0; i < chunks.length; i++) {
    assert.ok(chunks[i].length <= 800);
    assert.ok(!chunks[i].startsWith(' ') && !chunks[i].endsWith(' '));
    if (i > 0) {
      assert.match(chunks[i], /^token\d+\b/, `chunk ${i} started mid-word: ${chunks[i].slice(0, 20)}`);
      const firstWord = chunks[i].split(' ')[0];
      assert.ok(chunks[i - 1].includes(firstWord), `chunk ${i} should overlap previous chunk`);
    }
  }
});

test('chunkPages preserves page numbers', () => {
  const out = chunkPages([
    { page: 1, text: 'First page content.' },
    { page: 2, text: 'Second page content.' },
  ]);
  assert.equal(out.length, 2);
  assert.deepEqual(out.map(c => c.page), [1, 2]);
});

test('topK ranks by dot product and handles k > length', () => {
  const ranked = topK(
    [1, 0],
    [
      { name: 'low', embedding: [0, 1] },
      { name: 'best', embedding: [0.9, 0.1] },
      { name: 'mid', embedding: [0.5, 0.5] },
    ],
    5
  );
  assert.deepEqual(ranked.map(r => r.name), ['best', 'mid', 'low']);
  assert.equal(ranked.length, 3);
  assert.ok(Math.abs(ranked[0].score - 0.9) < 1e-9);
});

test('extractPages reads multi-page PDF buffers with 1-based page numbers', async () => {
  const buf = makeMultiPagePdf(['Page one alpha', 'Page two beta']);
  const pages = await extractPages({ originalname: 'sample.pdf', buffer: buf });
  assert.equal(pages.length, 2);
  assert.equal(pages[0].page, 1);
  assert.match(pages[0].text, /Page one alpha/);
  assert.equal(pages[1].page, 2);
  assert.match(pages[1].text, /Page two beta/);
});

test('extractPages rejects unsupported extensions with 400', async () => {
  await assert.rejects(
    () => extractPages({ originalname: 'data.csv', buffer: Buffer.from('a,b') }),
    err => err.status === 400 && /PDF, TXT or MD/.test(err.message)
  );
});

test('buildOpenAICompatUrl normalizes trailing slashes and existing suffix', () => {
  assert.equal(
    buildOpenAICompatUrl('https://generativelanguage.googleapis.com/v1beta/openai/'),
    'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions'
  );
  assert.equal(
    buildOpenAICompatUrl('https://api.groq.com/openai/v1'),
    'https://api.groq.com/openai/v1/chat/completions'
  );
  assert.equal(
    buildOpenAICompatUrl('https://example.com/v1/chat/completions'),
    'https://example.com/v1/chat/completions'
  );
});

test('parseGitHubUrl parses URLs, shorthand, .git, and /tree paths', () => {
  const basic = parseGitHubUrl('https://github.com/facebook/react.git');
  assert.equal(basic.owner, 'facebook');
  assert.equal(basic.repo, 'react');
  assert.equal(basic.branch, '');
  assert.equal(basic.subpath, '');

  const shorthand = parseGitHubUrl('vercel/next.js');
  assert.equal(shorthand.owner, 'vercel');
  assert.equal(shorthand.repo, 'next.js');

  const tree = parseGitHubUrl('https://github.com/org/app/tree/dev/packages/api');
  assert.equal(tree.owner, 'org');
  assert.equal(tree.repo, 'app');
  assert.equal(tree.branch, 'dev');
  assert.equal(tree.subpath, 'packages/api');
});

test('parseGitHubUrl rejects non-github hosts and malformed URLs', () => {
  assert.throws(() => parseGitHubUrl('https://gitlab.com/org/repo'), err => err.status === 400);
  assert.throws(() => parseGitHubUrl('https://evil.com/github.com/repo'), err => err.status === 400);
  assert.throws(() => parseGitHubUrl('https://github.com/onlyowner'), err => err.status === 400);
  assert.throws(() => parseGitHubUrl('https://github.com/org/repo/tree/bad%E0%A4%Apath'), err => err.status === 400);
});

test('filterRepoFiles excludes ignored dirs, lockfiles, binaries, secrets, and respects subpath', () => {
  const files = filterRepoFiles([
    { type: 'blob', path: 'README.md', size: 120 },
    { type: 'blob', path: 'src/index.js', size: 500 },
    { type: 'blob', path: 'src/logo.png', size: 800 },
    { type: 'blob', path: 'src/.env', size: 100 },
    { type: 'blob', path: 'src/.env.local', size: 100 },
    { type: 'blob', path: 'src/.env.example', size: 100 },
    { type: 'blob', path: 'src/private.pem', size: 100 },
    { type: 'blob', path: 'node_modules/pkg/index.js', size: 300 },
    { type: 'blob', path: 'package-lock.json', size: 2000 },
    { type: 'blob', path: 'src/app.min.js', size: 200 },
    { type: 'blob', path: 'src/huge.js', size: 500000 },
    { type: 'tree', path: 'src', size: 0 },
  ], 'src');
  assert.deepEqual(files.map(f => f.path), ['src/index.js', 'src/.env.example']);
});

test('selectRelevantFiles validates LLM output and falls back to keyword scoring', async () => {
  const files = [
    { path: 'README.md', size: 100 },
    { path: 'src/auth.js', size: 200 },
    { path: 'src/db.js', size: 200 },
    { path: 'src/ui/App.jsx', size: 200 },
    { path: 'src/utils.js', size: 200 },
    { path: 'tests/auth.test.js', size: 200 },
    { path: 'package.json', size: 200 },
  ];

  const picked = await selectRelevantFiles(
    'How does auth work?',
    files,
    async () => '```json\n["src/auth.js", "fake/hallucinated.js", "tests/auth.test.js"]\n```',
    4
  );
  assert.deepEqual(picked.map(f => f.path), ['src/auth.js', 'tests/auth.test.js']);

  const fallback = await selectRelevantFiles(
    'How is auth implemented?',
    files,
    async () => 'not valid json',
    3
  );
  assert.ok(fallback.some(f => f.path === 'src/auth.js'));
  assert.equal(fallback.length, 3);
  assert.ok(scorePathMatch('database db', files, 2).some(f => f.path === 'src/db.js'));
});

test('parseGitHubUrl clears URL subpath when branchOverride is supplied', () => {
  const overridden = parseGitHubUrl('https://github.com/org/app/tree/feature/login', 'feature/login', '');
  assert.equal(overridden.branch, 'feature/login');
  assert.equal(overridden.subpath, '');

  const both = parseGitHubUrl('https://github.com/org/app/tree/feature/login', 'feature/login', 'packages/api');
  assert.equal(both.branch, 'feature/login');
  assert.equal(both.subpath, 'packages/api');
});

test('fetchRepoMeta rejects private GitHub repositories with 403', async t => {
  const realFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (String(url).startsWith('https://api.github.com/repos/org/secret')) {
      return new Response(JSON.stringify({
        name: 'secret',
        owner: { login: 'org' },
        default_branch: 'main',
        private: true,
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return realFetch(url, init);
  });

  await assert.rejects(
    () => fetchRepoMeta('org', 'secret', ''),
    err => err.status === 403 && /public/i.test(err.message)
  );
});

test('resolveBranchAndSubpath resolves slash branch names using matching-refs', async t => {
  const realFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (String(url).includes('/git/matching-refs/heads/feature')) {
      return new Response(JSON.stringify([
        { ref: 'refs/heads/feature' },
        { ref: 'refs/heads/feature/login' },
        { ref: 'refs/heads/feature/log' },
      ]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return realFetch(url, init);
  });

  assert.deepEqual(
    await resolveBranchAndSubpath('org', 'app', 'feature', 'login'),
    { branch: 'feature/login', subpath: '' }
  );
  assert.deepEqual(
    await resolveBranchAndSubpath('org', 'app', 'feature', 'login/packages/api'),
    { branch: 'feature/login', subpath: 'packages/api' }
  );
});

test('formatFileSources and buildRepoPrompt preserve lines and GitHub blob links', () => {
  const sources = formatFileSources('org', 'repo', 'feature/login', [
    { path: 'src/a b.js', text: 'line1\nline2', lineCount: 2, truncated: false },
  ]);
  assert.equal(sources[0].isCode, true);
  assert.equal(sources[0].endLine, 2);
  assert.equal(sources[0].url, 'https://github.com/org/repo/blob/feature/login/src/a%20b.js');

  const prompt = buildRepoPrompt('what happens?', 'org/repo', 'feature/login', sources, 10);
  assert.match(prompt, /1 \| line1/);
  assert.match(prompt, /2 \| line2/);
  assert.match(prompt, /\[1\] src\/a b\.js/);
});

test('extractRepoImportEdges resolves JS/TS and Python relative imports within fetched sources', () => {
  const edges = extractRepoImportEdges([
    { filePath: 'src/index.js', text: "import { auth } from './auth';\nconst db = require('./db/index.js');\nimport React from 'react';" },
    { filePath: 'src/auth.js', text: "export { hash } from './crypto';" },
    { filePath: 'src/crypto.js', text: 'export const hash = x => x;' },
    { filePath: 'src/db/index.js', text: 'module.exports = {};' },
    { filePath: 'app/main.py', text: 'from .utils import run\n' },
    { filePath: 'app/utils.py', text: 'def run(): pass\n' },
  ]);
  assert.deepEqual(edges, [
    { from: 'src/index.js', to: 'src/auth.js' },
    { from: 'src/index.js', to: 'src/db/index.js' },
    { from: 'src/auth.js', to: 'src/crypto.js' },
    { from: 'app/main.py', to: 'app/utils.py' },
  ]);
});
