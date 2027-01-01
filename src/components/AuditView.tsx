import { useMemo, useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import { generateAuditMarkdown } from '../lib/generators';
import type { CleaningResult } from '../types/pipeline';

interface AuditViewProps {
  result: CleaningResult;
  fileName: string;
}

type AuditFilter = 'all' | 'modified' | 'dropped' | 'target';

export function AuditView({ result, fileName }: AuditViewProps) {
  const [filter, setFilter] = useState<AuditFilter>('all');
  const [copied, setCopied] = useState(false);

  const markdown = useMemo(() => generateAuditMarkdown(result), [result]);

  const filteredEntries = useMemo(() => {
    return result.auditEntries.filter((e) => {
      if (filter === 'dropped') return e.dropped;
      if (filter === 'target') return e.inferredType === 'target';
      if (filter === 'modified') return e.affectedCells > 0 || e.dropped;
      return true;
    });
  }, [result.auditEntries, filter]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(markdown);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback ignored silently inside restricted contexts
    }
  };

  const handleDownloadMd = () => {
    const base = fileName.replace(/\.[^/.]+$/, '');
    const blob = new Blob([`# Extraction & Cleaning Audit — ${fileName}\n\n${markdown}\n`], {
      type: 'text/markdown;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${base}_cleaning_audit.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900">
            Part 1: Extraction &amp; Cleaning Audit
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Column-by-column record of format anomalies, applied actions, and ML rationale.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-md text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copied Markdown' : 'Copy Markdown'}
          </button>
          <button
            type="button"
            onClick={handleDownloadMd}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-md text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Save .md
          </button>
        </div>
      </div>

      <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start w-fit">
        {([
          ['all', `All Columns (${result.auditEntries.length})`],
          ['modified', `Modified (${result.auditEntries.filter((e) => e.affectedCells > 0 || e.dropped).length})`],
          ['dropped', `Dropped (${result.droppedColumns.length})`],
          ['target', 'Target'],
        ] as [AuditFilter, string][]).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setFilter(id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              filter === id
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="py-2.5 px-4 text-left font-semibold text-slate-800 whitespace-nowrap w-[18%]">
                  Column Name
                </th>
                <th className="py-2.5 px-4 text-left font-semibold text-slate-800 w-[26%]">
                  Source Format Issue
                </th>
                <th className="py-2.5 px-4 text-left font-semibold text-slate-800 w-[26%]">
                  Cleaning Action Applied
                </th>
                <th className="py-2.5 px-4 text-left font-semibold text-slate-800 w-[30%]">
                  Why
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredEntries.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-8 text-center text-slate-500">
                    No columns match this filter.
                  </td>
                </tr>
              ) : (
                filteredEntries.map((entry) => (
                  <tr key={entry.columnName} className="hover:bg-slate-50/70 transition-colors align-top">
                    <td className="py-3 px-4">
                      <div className="font-mono font-semibold text-slate-900">{entry.columnName}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {entry.dropped
                          ? 'Dropped'
                          : entry.inferredType === 'target'
                            ? 'Protected target'
                            : entry.inferredType.charAt(0).toUpperCase() + entry.inferredType.slice(1)}
                        {!entry.dropped && entry.affectedCells > 0 && (
                          <>
                            <span aria-hidden="true"> · </span>
                            <span className="tabular-nums">{entry.affectedCells} cells</span>
                          </>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-slate-700 leading-relaxed">{entry.sourceIssue}</td>
                    <td
                      className={`py-3 px-4 leading-relaxed font-medium ${
                        entry.dropped
                          ? 'text-rose-700'
                          : entry.inferredType === 'target'
                            ? 'text-[#1D4ED8]'
                            : 'text-slate-800'
                      }`}
                    >
                      {entry.cleaningAction}
                    </td>
                    <td className="py-3 px-4 text-slate-600 leading-relaxed">{entry.why}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Column Statistical Distribution Reference */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-slate-900">
            Leak-Free Imputation &amp; IQR Fence Summary
          </h3>
          <span className="text-xs text-slate-500 tabular-nums">
            Fitted strictly on {result.splitStats.trainRows} training rows ({result.splitStats.trainRatioPct}%) · {result.splitStats.testRows} holdout test rows untouched
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="py-2 px-4 text-left font-medium text-slate-600">Column</th>
                <th className="py-2 px-4 text-left font-medium text-slate-600">Type</th>
                <th className="py-2 px-4 text-right font-medium text-slate-600">Nulls Before</th>
                <th className="py-2 px-4 text-right font-medium text-slate-600">Nulls After</th>
                <th className="py-2 px-4 text-right font-medium text-slate-600">Skew</th>
                <th className="py-2 px-4 text-left font-medium text-slate-600">Imputation</th>
                <th className="py-2 px-4 text-right font-medium text-slate-600">IQR Bounds</th>
                <th className="py-2 px-4 text-right font-medium text-slate-600">Capped</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {result.columnStats
                .filter((st) => st.type !== 'dropped' && st.type !== 'id')
                .map((st) => (
                  <tr key={st.name} className="hover:bg-slate-50/60">
                    <td className="py-2 px-4 font-mono font-medium text-slate-900">{st.name}</td>
                    <td className="py-2 px-4 text-slate-600">
                      {st.unitNormalizedTo ? `numeric (${st.unitNormalizedTo})` : st.type}
                    </td>
                    <td className="py-2 px-4 text-right font-mono tabular-nums text-slate-700">
                      {st.nullCountBefore}
                    </td>
                    <td className="py-2 px-4 text-right font-mono tabular-nums text-emerald-700">
                      {st.nullCountAfter}
                    </td>
                    <td className="py-2 px-4 text-right font-mono tabular-nums text-slate-600">
                      {st.skewness !== undefined ? st.skewness.toFixed(2) : '—'}
                    </td>
                    <td className="py-2 px-4 text-slate-700 font-mono">
                      {st.imputeMethod ? `${st.imputeMethod} (${st.imputeValue})` : 'protected'}
                    </td>
                    <td className="py-2 px-4 text-right font-mono tabular-nums text-slate-600">
                      {st.iqrLower !== undefined && st.iqrUpper !== undefined
                        ? `[${st.iqrLower}, ${st.iqrUpper}]`
                        : '—'}
                    </td>
                    <td className="py-2 px-4 text-right font-mono tabular-nums text-amber-700">
                      {st.outliersCapped}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
