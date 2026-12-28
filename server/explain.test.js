import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCoverageSummary,
  buildDiagramPrompt,
  extractFlowchartNodeIds,
  generateDiagramWithRetry,
  validateDiagram,
  validateExplainConfig,
  validateMermaidCode,
} from './explain.js';

test('validateExplainConfig normalizes type and caps focus length', () => {
  const ok = validateExplainConfig({ docId: ' 123 ', type: 'FLOW', focus: ' auth pipeline ' });
  assert.deepEqual(ok, { docId: '123', type: 'flow', focus: 'auth pipeline' });

  const fallback = validateExplainConfig({ type: 'unknown' });
  assert.equal(fallback.type, 'auto');

  assert.throws(
    () => validateExplainConfig({ focus: 'x'.repeat(201) }),
    err => err.status === 400
  );
});

test('buildCoverageSummary labels repo files and grouped document pages deterministically', () => {
  const repoCov = buildCoverageSummary([
    { name: 'server/index.js', filePath: 'server/index.js', isCode: true },
    { name: 'server/rag.js', filePath: 'server/rag.js', isCode: true },
    { name: 'server/index.js', filePath: 'server/index.js', isCode: true },
  ], true);
  assert.equal(repoCov.count, 2);
  assert.equal(repoCov.label, 'Covers 2 files: server/index.js, server/rag.js');

  const docCov = buildCoverageSummary([
    { name: 'spec.pdf', page: 5 },
    { name: 'spec.pdf', page: 1 },
    { name: 'spec.pdf', page: 1 },
    { name: 'notes.md', page: null },
  ], false);
  assert.equal(docCov.count, 2);
  assert.equal(docCov.label, 'Covers spec.pdf (p. 1, 5) · notes.md');
});

test('validateMermaidCode accepts valid diagrams and rejects unsafe or broken syntax', () => {
  const good = validateMermaidCode('```mermaid\nflowchart TD\n  A["Client"] --> B["API"]\n```');
  assert.equal(good.ok, true);
  assert.match(good.code, /^flowchart TD/);

  const seq = validateMermaidCode('sequenceDiagram\n  Client->>API: POST /ask');
  assert.equal(seq.ok, true);

  assert.equal(validateMermaidCode('%%{init: {"securityLevel":"loose"}}%%\nflowchart TD\n  A --> B').ok, false);
  assert.equal(validateMermaidCode('flowchart TD\n  A --> B\n  click A "javascript:alert(1)"').ok, false);
  assert.equal(validateMermaidCode('flowchart TD\n  A["Unclosed --> B').ok, false);
  assert.equal(validateMermaidCode('flowchart TD\n  A["Extra"] --> B]("Nope")').ok, false);
  assert.equal(validateMermaidCode('not a mermaid diagram\nhello world').ok, false);
});

test('validateDiagram requires every node to have a valid integer sourceIndex with no default to [1]', () => {
  const valid = validateDiagram(JSON.stringify({
    title: 'Auth Flow',
    summary: 'Shows login [1] and session storage [2].',
    mermaid: 'flowchart LR\n  A["Login"] --> B["Session DB"]',
    nodes: [
      { id: 'A', label: 'Login', description: 'Checks password [1]', sourceIndex: 1 },
      { id: 'B', label: 'Session DB', description: 'Stores token hash [2]', sourceIndex: 2 },
    ],
  }), 2);
  assert.equal(valid.ok, true);
  assert.equal(valid.diagram.nodes.length, 2);
  assert.equal(valid.diagram.nodes[1].sourceIndex, 2);

  for (const badIdx of [undefined, null, 0, 3, '1', true, 1.5]) {
    const res = validateDiagram({
      title: 'Bad',
      mermaid: 'flowchart LR\n  A["One"] --> B["Two"]',
      nodes: [
        { id: 'A', label: 'One', sourceIndex: 1 },
        { id: 'B', label: 'Two', sourceIndex: badIdx },
      ],
    }, 2);
    assert.equal(res.ok, false, `expected invalid sourceIndex ${String(badIdx)} to fail`);
  }

  const emptyNodes = validateDiagram({
    title: 'Empty',
    mermaid: 'flowchart LR\n  A["One"] --> B["Two"]',
    nodes: [],
  }, 2);
  assert.equal(emptyNodes.ok, false);

  assert.deepEqual(
    extractFlowchartNodeIds('flowchart TD\n  subgraph Core\n  A["Entry"] --> B["API"]\n  B --> C["DB"]\n  end'),
    ['A', 'B', 'C']
  );

  const unlistedNode = validateDiagram({
    title: 'Sneaky',
    mermaid: 'flowchart LR\n  A["Listed"] --> B["AlsoListed"]\n  C["Unlisted"] --> B',
    nodes: [
      { id: 'A', label: 'Listed', sourceIndex: 1 },
      { id: 'B', label: 'AlsoListed', sourceIndex: 2 },
    ],
  }, 2);
  assert.equal(unlistedNode.ok, false);
  assert.match(unlistedNode.reason, /missing from "nodes"/);
  assert.match(unlistedNode.reason, /\bC\b/);
});

test('generateDiagramWithRetry allows exactly one retry on invalid syntax or sourceIndex', async () => {
  const prompt = buildDiagramPrompt({
    sources: [
      { name: 'a.js', isCode: true, startLine: 1, endLine: 2, text: 'one\ntwo' },
      { name: 'b.js', isCode: true, startLine: 1, endLine: 2, text: 'three\nfour' },
    ],
    scopeName: 'org/repo',
    isRepo: true,
    type: 'architecture',
    focus: 'auth',
  });
  assert.match(prompt, /sourceIndex/);

  // 1) Valid on first attempt -> 1 call
  let calls = 0;
  const firstOk = await generateDiagramWithRetry({
    system: 'sys',
    prompt,
    maxSources: 2,
    completeFn: async () => {
      calls += 1;
      return JSON.stringify({
        title: 'OK',
        mermaid: 'flowchart TD\n  A["One"] --> B["Two"]',
        nodes: [
          { id: 'A', label: 'One', sourceIndex: 1 },
          { id: 'B', label: 'Two', sourceIndex: 2 },
        ],
      });
    },
  });
  assert.equal(calls, 1);
  assert.equal(firstOk.retried, false);
  assert.equal(firstOk.diagram.title, 'OK');

  // 2) Invalid syntax then valid -> 2 calls, repair prompt includes reason
  const seenPrompts = [];
  const repaired = await generateDiagramWithRetry({
    system: 'sys',
    prompt,
    maxSources: 2,
    completeFn: async (_sys, p) => {
      seenPrompts.push(p);
      if (seenPrompts.length === 1) {
        return JSON.stringify({
          title: 'Broken',
          mermaid: 'flowchart TD\n  A["Unclosed --> B',
          nodes: [{ id: 'A', label: 'A', sourceIndex: 1 }],
        });
      }
      return JSON.stringify({
        title: 'Repaired',
        mermaid: 'flowchart TD\n  A["A"] --> B["B"]',
        nodes: [
          { id: 'A', label: 'A', sourceIndex: 1 },
          { id: 'B', label: 'B', sourceIndex: 2 },
        ],
      });
    },
  });
  assert.equal(seenPrompts.length, 2);
  assert.equal(repaired.retried, true);
  assert.equal(repaired.diagram.title, 'Repaired');
  assert.match(seenPrompts[1], /Unbalanced quotes or brackets/);

  // 3) Invalid twice -> stops at 2 calls and returns diagram: null
  let failCalls = 0;
  const failed = await generateDiagramWithRetry({
    system: 'sys',
    prompt,
    maxSources: 2,
    completeFn: async () => {
      failCalls += 1;
      return JSON.stringify({
        title: 'Still bad',
        mermaid: 'flowchart TD\n  A["A"] --> B["B"]',
        nodes: [{ id: 'A', label: 'A', sourceIndex: 99 }],
      });
    },
  });
  assert.equal(failCalls, 2);
  assert.equal(failed.diagram, null);
  assert.match(failed.reason, /invalid sourceIndex/);
});
