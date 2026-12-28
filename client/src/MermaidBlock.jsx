import { useEffect, useRef, useState } from 'react';
import mermaid from 'mermaid';

let mermaidReady = false;
function ensureMermaidInit() {
  if (mermaidReady) return;
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme: 'base',
    flowchart: { htmlLabels: false, curve: 'basis' },
    themeVariables: {
      primaryColor: '#ffffff',
      primaryTextColor: '#171717',
      primaryBorderColor: '#0f766e',
      lineColor: '#525252',
      secondaryColor: '#f4f4f5',
      tertiaryColor: '#fafafa',
      fontFamily: "'IBM Plex Sans', system-ui, sans-serif",
    },
  });
  mermaidReady = true;
}

let renderCounter = 0;

export default function MermaidBlock({ code, zoom = 1, onSvg, onError, compact = false }) {
  const [svg, setSvg] = useState('');
  const [errMsg, setErrMsg] = useState('');
  const onSvgRef = useRef(onSvg);
  const onErrorRef = useRef(onError);
  onSvgRef.current = onSvg;
  onErrorRef.current = onError;

  useEffect(() => {
    const trimmed = String(code || '').trim();
    if (!trimmed) {
      setSvg('');
      setErrMsg('');
      onSvgRef.current?.('');
      onErrorRef.current?.('');
      return;
    }

    let cancelled = false;
    const renderId = `grounded-mmd-${++renderCounter}`;
    ensureMermaidInit();

    (async () => {
      try {
        await mermaid.parse(trimmed);
        const out = await mermaid.render(renderId, trimmed);
        if (!cancelled) {
          setSvg(out.svg);
          setErrMsg('');
          onSvgRef.current?.(out.svg);
          onErrorRef.current?.('');
        }
      } catch (err) {
        document.getElementById(`d${renderId}`)?.remove();
        const message = err?.message || 'Could not render Mermaid diagram syntax.';
        if (!cancelled) {
          setSvg('');
          setErrMsg(message);
          onSvgRef.current?.('');
          onErrorRef.current?.(message);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [code]);

  if (errMsg) {
    return compact ? (
      <pre className="source-code exp-code"><code>{code}</code></pre>
    ) : null;
  }

  return (
    <div className={`exp-canvas ${compact ? 'is-compact' : ''}`}>
      <div
        className="exp-svg-wrap"
        style={{ transform: `scale(${zoom})`, transformOrigin: 'top left' }}
        dangerouslySetInnerHTML={{ __html: svg }}
      />
    </div>
  );
}
