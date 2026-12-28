import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import AskPanel from './AskPanel.jsx';

describe('AskPanel', () => {
  it('enforces maxLength 2000 and shows remaining counter near the limit', () => {
    const ref = { current: {} };
    render(
      <AskPanel
        turns={[]}
        starters={['Summarize']}
        isRepoSelected={false}
        selectedDoc={null}
        uploadedFileCount={1}
        busy=""
        submitQuestion={vi.fn()}
        openInspector={vi.fn()}
        activeCite=""
        sourceRefs={ref}
        jumpToSource={vi.fn()}
        endRef={{ current: null }}
        error=""
        setError={vi.fn()}
        questionInputRef={{ current: null }}
        question={'q'.repeat(1960)}
        setQuestion={vi.fn()}
        ask={vi.fn()}
      />
    );

    const input = screen.getByLabelText('Question');
    expect(input).toHaveAttribute('maxLength', '2000');
    expect(screen.getByText('40')).toBeInTheDocument();
  });
});
