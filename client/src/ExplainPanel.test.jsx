import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import ExplainPanel from './ExplainPanel.jsx';
import { IconArrowRight, IconCheck, IconChevronDown, IconClose, IconCopy, IconExternal } from './icons.jsx';

vi.mock('./MermaidBlock.jsx', () => ({
  default: ({ code }) => <div data-testid="mermaid-mock">{code}</div>,
}));

describe('ExplainPanel', () => {
  it('loads cached diagram, shows coverage & import count, and bridges to Ask and Interview', () => {
    const userId = 'u-test';
    localStorage.setItem(
      `rag-explain:${userId}:doc-1`,
      JSON.stringify({
        isRepo: true,
        coverage: { isRepo: true, count: 2, label: 'Covers 2 files: a.js, b.js' },
        importEdges: [{ from: 'a.js', to: 'b.js' }],
        sources: [
          { name: 'a.js', isCode: true, startLine: 1, endLine: 2, text: 'import b from "./b"' },
          { name: 'b.js', isCode: true, startLine: 1, endLine: 2, text: 'export default 1' },
        ],
        diagram: {
          title: 'Repo Flow',
          summary: 'Connects entry [1] to helper [2].',
          mermaid: 'flowchart LR\n  A["Entry"] --> B["Helper"]',
          nodes: [
            { id: 'A', label: 'Entry', description: 'Starts flow [1]', sourceIndex: 1 },
            { id: 'B', label: 'Helper', description: 'Returns value [2]', sourceIndex: 2 },
          ],
        },
        retried: false,
      })
    );

    const onAskNode = vi.fn();
    const onQuizNode = vi.fn();
    render(
      <ExplainPanel
        userId={userId}
        selectedDoc={{ _id: 'doc-1', name: 'org/repo', sourceType: 'github', branch: 'main' }}
        isRepoSelected
        uploadedFileCount={0}
        authApi={vi.fn()}
        busy=""
        setBusy={vi.fn()}
        setError={vi.fn()}
        error=""
        onAskNode={onAskNode}
        onQuizNode={onQuizNode}
        IconExternal={IconExternal}
        IconChevronDown={IconChevronDown}
        IconArrowRight={IconArrowRight}
        IconClose={IconClose}
        IconCopy={IconCopy}
        IconCheck={IconCheck}
      />
    );

    expect(screen.getByText('Covers 2 files: a.js, b.js')).toBeInTheDocument();
    expect(screen.getByText(/1 verified import/)).toBeInTheDocument();
    expect(screen.getByTestId('mermaid-mock')).toHaveTextContent('flowchart LR');

    fireEvent.click(screen.getAllByRole('button', { name: 'Ask about this' })[0]);
    expect(onAskNode).toHaveBeenCalledWith(expect.stringContaining('Entry'));

    fireEvent.click(screen.getAllByRole('button', { name: 'Quiz me' })[1]);
    expect(onQuizNode).toHaveBeenCalledWith('Helper');
  });
});
