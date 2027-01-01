import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import type { CellDiff, CellValue, CleaningResult, DataRow } from '../types/pipeline';

interface DataGridViewProps {
  result: CleaningResult;
  targetColumn: string | null;
}

type GridMode = 'cleaned' | 'raw' | 'changes';

function formatCell(val: CellValue): string {
  if (val === null || val === undefined || val === '') return '—';
  return String(val);
}

export function DataGridView({ result, targetColumn }: DataGridViewProps) {
  const [mode, setMode] = useState<GridMode>('cleaned');
  const [search, setSearch] = useState('');
  const [selectedCell, setSelectedCell] = useState<{ rowIdx: number; col: string; diff: CellDiff } | null>(null);

  const numericColSet = useMemo(() => {
    const s = new Set<string>();
    for (const st of result.columnStats) {
      if (st.type === 'numeric') s.add(st.name);
    }
    return s;
  }, [result.columnStats]);

  const activeColumns = mode === 'raw' ? result.originalColumns : result.cleanedColumns;

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    const baseRows: { row: DataRow; originalIdx: number }[] =
      mode === 'raw'
        ? result.originalRows.map((row, idx) => ({ row, originalIdx: idx }))
        : result.cleanedRows.map((row, idx) => ({ row, originalIdx: idx }));

    return baseRows.filter(({ row, originalIdx }) => {
      if (mode === 'changes' && !result.cellDiffs[originalIdx]) return false;
      if (!q) return true;
      return activeColumns.some((col) => formatCell(row[col]).toLowerCase().includes(q));
    });
  }, [mode, search, result, activeColumns]);

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start">
          <button
            type="button"
            onClick={() => {
              setMode('cleaned');
              setSelectedCell(null);
            }}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              mode === 'cleaned'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Cleaned ({result.cleanedRows.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('raw');
              setSelectedCell(null);
            }}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              mode === 'raw'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Raw Input ({result.originalRows.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('changes');
              setSelectedCell(null);
            }}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              mode === 'changes'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Modified Rows ({Object.keys(result.cellDiffs).length})
          </button>
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter table rows..."
            className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/20 focus:border-[#1D4ED8]"
          />
        </div>
      </div>

      {mode !== 'raw' && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <div className="flex items-center gap-4">
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block w-3 h-3 rounded-xs bg-[#EFF6FF] border border-[#BFDBFE]" />
              Cleaned / Imputed / Normalized
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block w-3 h-3 rounded-xs bg-[#FEF3C7] border border-[#FDE68A]" />
              1.5×IQR Outlier Capped
            </span>
          </div>
          <span>Click any highlighted cell to inspect before &amp; after</span>
        </div>
      )}

      {selectedCell && (
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 px-4 py-2.5 bg-white border border-slate-200 rounded-lg text-xs">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-slate-700">
            <span className="font-mono font-semibold text-slate-900">
              Row {selectedCell.rowIdx + 1} · {selectedCell.col}
            </span>
            <span aria-hidden="true" className="text-slate-300">|</span>
            <span className="font-mono text-slate-500 line-through">{selectedCell.diff.before}</span>
            <span aria-hidden="true" className="text-slate-400">→</span>
            <span className="font-mono font-semibold text-[#1D4ED8]">{selectedCell.diff.after}</span>
            <span aria-hidden="true" className="text-slate-300">|</span>
            <span className="text-slate-600">{selectedCell.diff.reason}</span>
          </div>
          <button
            type="button"
            onClick={() => setSelectedCell(null)}
            className="text-xs font-medium text-slate-500 hover:text-slate-900 whitespace-nowrap shrink-0 self-start sm:self-center"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto max-h-[480px] overflow-y-auto scroll-clean">
          <table className="w-full text-xs border-collapse">
            <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200">
              <tr>
                <th className="py-2.5 px-3 text-left font-medium text-slate-500 w-10 border-r border-slate-200/70">
                  #
                </th>
                {activeColumns.map((col) => {
                  const isNumeric = numericColSet.has(col);
                  const isTarget = col === targetColumn;
                  return (
                    <th
                      key={col}
                      className={`py-2.5 px-3 font-semibold text-slate-800 whitespace-nowrap border-r border-slate-200/60 last:border-r-0 ${
                        isNumeric && mode !== 'raw' ? 'text-right' : 'text-left'
                      }`}
                    >
                      <span>{col}</span>
                      {isTarget && (
                        <span className="ml-1.5 font-normal text-[#1D4ED8]">· target</span>
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredEntries.length === 0 ? (
                <tr>
                  <td
                    colSpan={activeColumns.length + 1}
                    className="py-10 text-center text-slate-500"
                  >
                    No rows match the current filter.
                  </td>
                </tr>
              ) : (
                filteredEntries.map(({ row, originalIdx }) => {
                  const rowDiffs = mode === 'raw' ? undefined : result.cellDiffs[originalIdx];
                  return (
                    <tr
                      key={`${mode}-${originalIdx}`}
                      className="hover:bg-slate-50/70 transition-colors"
                    >
                      <td className="py-2 px-3 font-mono text-slate-400 tabular-nums border-r border-slate-100">
                        {originalIdx + 1}
                      </td>
                      {activeColumns.map((col) => {
                        const val = row[col];
                        const diff = rowDiffs?.[col];
                        const isNumeric = numericColSet.has(col);
                        const isNull = val === null || val === undefined || String(val).trim() === '';
                        const highlightClass =
                          diff?.kind === 'capped'
                            ? 'cell-capped cursor-pointer'
                            : diff
                              ? 'cell-changed cursor-pointer'
                              : '';

                        return (
                          <td
                            key={col}
                            title={diff ? `${diff.before} → ${diff.after} (${diff.reason})` : undefined}
                            onClick={() => {
                              if (diff) setSelectedCell({ rowIdx: originalIdx, col, diff });
                            }}
                            className={`py-2 px-3 whitespace-nowrap border-r border-slate-100 last:border-r-0 ${
                              isNumeric && mode !== 'raw'
                                ? 'text-right font-mono tabular-nums'
                                : 'text-left'
                            } ${isNull && mode === 'raw' ? 'text-rose-600 font-mono' : 'text-slate-800'} ${highlightClass}`}
                          >
                            {isNull && mode === 'raw' ? 'null' : formatCell(val)}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {result.droppedColumns.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-lg px-4 py-3">
          <h4 className="text-xs font-semibold text-slate-900 mb-2">
            Dropped Columns ({result.droppedColumns.length})
          </h4>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-1.5 text-xs">
            {result.droppedColumns.map((col) => (
              <div key={col.name} className="flex items-baseline gap-2 min-w-0">
                <span className="font-mono font-medium text-rose-700 shrink-0">{col.name}</span>
                <span aria-hidden="true" className="text-slate-300">·</span>
                <span className="text-slate-600 truncate" title={col.reason}>{col.reason}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
