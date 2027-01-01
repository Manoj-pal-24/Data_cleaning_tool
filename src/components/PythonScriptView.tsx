import { useMemo, useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import { generatePythonPipeline } from '../lib/generators';
import type { CleaningConfig, CleaningResult, RawDataset } from '../types/pipeline';

interface PythonScriptViewProps {
  dataset: RawDataset;
  config: CleaningConfig;
  result: CleaningResult;
}

export function PythonScriptView({ dataset, config, result }: PythonScriptViewProps) {
  const [copied, setCopied] = useState(false);

  const script = useMemo(
    () => generatePythonPipeline(dataset, config, result),
    [dataset, config, result],
  );

  const lines = useMemo(() => script.split('\n'), [script]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(script);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard fallback omitted
    }
  };

  const handleDownload = () => {
    const base = dataset.fileName.replace(/\.[^/.]+$/, '').replace(/[^a-zA-Z0-9_-]+/g, '_') || 'pipeline';
    const blob = new Blob([script], { type: 'text/x-python;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `clean_${base}.py`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const scrollToSymbol = (symbol: string) => {
    const idx = lines.findIndex((ln) => ln.startsWith(`def ${symbol}(`));
    if (idx >= 0) {
      const el = document.getElementById(`py-line-${idx + 1}`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900">
            Part 2: Complete Multi-Format Python Pipeline
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Tailored script with <span className="font-mono text-slate-700">load_any_format</span>,{' '}
            <span className="font-mono text-slate-700">clean_dataset</span>, and{' '}
            <span className="font-mono text-slate-700">export_same_format</span> for{' '}
            <span className="font-mono text-slate-700">{dataset.fileName}</span>.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-md text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copied Script' : 'Copy Python'}
          </button>
          <button
            type="button"
            onClick={handleDownload}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#1D4ED8] text-white rounded-md hover:bg-[#1E40AF] transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Download .py
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-600">
        <span className="font-medium text-slate-800">Jump to:</span>
        {['load_any_format', 'clean_dataset', 'export_same_format'].map((fn) => (
          <button
            key={fn}
            type="button"
            onClick={() => scrollToSymbol(fn)}
            className="font-mono text-[#1D4ED8] hover:underline whitespace-nowrap shrink-0"
          >
            {fn}()
          </button>
        ))}
        <span aria-hidden="true" className="text-slate-300 hidden sm:inline">·</span>
        <span className="tabular-nums text-slate-500">{lines.length} lines</span>
      </div>

      <div className="bg-[#0F172A] border border-slate-800 rounded-lg overflow-hidden">
        <div className="max-h-[560px] overflow-auto scroll-clean py-4">
          <table className="w-full border-collapse font-mono text-[12px] leading-[1.6]">
            <tbody>
              {lines.map((line, idx) => {
                const isComment = line.trimStart().startsWith('#');
                const isDef = line.trimStart().startsWith('def ') || line.trimStart().startsWith('if __name__');
                const isDoc = line.trimStart().startsWith('"""');
                const textColor = isComment
                  ? 'text-slate-400'
                  : isDef
                    ? 'text-sky-300 font-medium'
                    : isDoc
                      ? 'text-emerald-300/90'
                      : 'text-slate-100';

                return (
                  <tr
                    key={idx}
                    id={`py-line-${idx + 1}`}
                    className="hover:bg-slate-800/50 transition-colors"
                  >
                    <td className="select-none text-right pr-4 pl-4 text-slate-600 tabular-nums align-top w-12">
                      {idx + 1}
                    </td>
                    <td className={`pr-6 whitespace-pre ${textColor}`}>{line || ' '}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
