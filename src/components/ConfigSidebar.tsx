import { useRef, useState } from 'react';
import { RotateCcw, Upload } from 'lucide-react';
import { FORMAT_META } from '../lib/fileIO';
import type {
  CategoricalImputeStrategy,
  CleaningConfig,
  NumericImputeStrategy,
  RawDataset,
} from '../types/pipeline';

interface ConfigSidebarProps {
  dataset: RawDataset;
  config: CleaningConfig;
  loadingFile: boolean;
  errorMsg: string | null;
  checkedCount: number;
  onFileSelected: (file: File) => void;
  onConfigChange: (next: CleaningConfig) => void;
  onResetConfig: () => void;
}

export function ConfigSidebar({
  dataset,
  config,
  loadingFile,
  errorMsg,
  checkedCount,
  onFileSelected,
  onConfigChange,
  onResetConfig,
}: ConfigSidebarProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) onFileSelected(file);
  };

  const update = <K extends keyof CleaningConfig>(key: K, value: CleaningConfig[K]) => {
    onConfigChange({ ...config, [key]: value });
  };

  return (
    <aside className="w-full lg:w-[280px] shrink-0 bg-white border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col">
      <div className="p-4 space-y-6">
        {/* Upload Dropzone */}
        <section>
          <h3 className="text-xs font-semibold text-slate-900 mb-2">Source Dataset</h3>
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
            onClick={() => inputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                inputRef.current?.click();
              }
            }}
            className={`cursor-pointer border-2 border-dashed rounded-xl px-3.5 py-4 text-center transition-all ${
              dragging
                ? 'border-[#1D4ED8] bg-[#EFF6FF]'
                : 'border-slate-200 bg-slate-50/70 hover:border-[#1D4ED8] hover:bg-[#EFF6FF]/50'
            }`}
          >
            <input
              ref={inputRef}
              type="file"
              accept=".csv,.xlsx,.xls,.json,.pdf,.docx"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onFileSelected(file);
                e.target.value = '';
              }}
            />
            <div className="w-8 h-8 rounded-lg bg-white border border-slate-200 flex items-center justify-center mx-auto mb-2 text-[#1D4ED8]">
              <Upload className="w-4 h-4" />
            </div>
            <div className="text-xs font-semibold text-slate-900">
              {loadingFile ? 'Extracting tables...' : 'Upload file or drop here'}
            </div>
            <div className="text-[11px] text-slate-500 mt-1">
              CSV · XLSX · JSON · PDF · DOCX
            </div>
          </div>
          {errorMsg && (
            <p className="text-[11px] text-rose-700 mt-2 leading-snug">{errorMsg}</p>
          )}
        </section>

        {/* Compact Pipeline Status */}
        <section className="border-t border-slate-100 pt-4">
          <div className="flex items-center justify-between text-xs mb-1.5">
            <span className="font-semibold text-slate-900">Cleaning Status</span>
            <span
              className={`font-mono font-semibold tabular-nums ${
                checkedCount === 6 ? 'text-emerald-700' : 'text-[#1D4ED8]'
              }`}
            >
              {checkedCount === 6 ? 'Done (6/6)' : `${checkedCount} / 6`}
            </span>
          </div>
          <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                checkedCount === 6 ? 'bg-emerald-500' : 'bg-[#1D4ED8]'
              }`}
              style={{ width: `${Math.round((checkedCount / 6) * 100)}%` }}
            />
          </div>
        </section>

        {/* Pipeline Controls */}
        <section className="border-t border-slate-100 pt-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-slate-900">Pipeline Rules</h3>
            <button
              type="button"
              onClick={onResetConfig}
              className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-900 whitespace-nowrap cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              Reset
            </button>
          </div>

          {/* Target Column */}
          <div>
            <label htmlFor="target-col-select" className="block text-[11px] font-medium text-slate-700 mb-1">
              Target Column (never impute)
            </label>
            <select
              id="target-col-select"
              value={config.targetColumn ?? ''}
              onChange={(e) => update('targetColumn', e.target.value || null)}
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/20 focus:border-[#1D4ED8]"
            >
              <option value="">None (unsupervised)</option>
              {dataset.columns.map((col) => (
                <option key={col} value={col}>
                  {col}
                </option>
              ))}
            </select>
          </div>

          {/* Numeric Imputation */}
          <div>
            <label htmlFor="num-impute-select" className="block text-[11px] font-medium text-slate-700 mb-1">
              Numeric Imputation
            </label>
            <select
              id="num-impute-select"
              value={config.numericImpute}
              onChange={(e) => update('numericImpute', e.target.value as NumericImputeStrategy)}
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/20 focus:border-[#1D4ED8]"
            >
              <option value="auto">Auto (median if skewed, else mean)</option>
              <option value="median">Force median</option>
              <option value="mean">Force mean</option>
            </select>
          </div>

          {/* Categorical Imputation */}
          <div>
            <label htmlFor="cat-impute-select" className="block text-[11px] font-medium text-slate-700 mb-1">
              Categorical Imputation
            </label>
            <select
              id="cat-impute-select"
              value={config.categoricalImpute}
              onChange={(e) => update('categoricalImpute', e.target.value as CategoricalImputeStrategy)}
              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]/20 focus:border-[#1D4ED8]"
            >
              <option value="unknown">Fill with &quot;Unknown&quot;</option>
              <option value="mode">Fill with train-split mode</option>
            </select>
          </div>

          {/* Sliders */}
          <div>
            <div className="flex items-center justify-between text-[11px] mb-1">
              <span className="font-medium text-slate-700">Train Split Guard</span>
              <span className="font-mono tabular-nums text-slate-900">{config.trainSplitPct}%</span>
            </div>
            <input
              type="range"
              min={60}
              max={90}
              step={5}
              value={config.trainSplitPct}
              onChange={(e) => update('trainSplitPct', Number(e.target.value))}
              className="w-full accent-[#1D4ED8]"
            />
          </div>

          <div>
            <div className="flex items-center justify-between text-[11px] mb-1">
              <span className="font-medium text-slate-700">Max Missingness Drop</span>
              <span className="font-mono tabular-nums text-slate-900">{config.missingThresholdPct}%</span>
            </div>
            <input
              type="range"
              min={40}
              max={95}
              step={5}
              value={config.missingThresholdPct}
              onChange={(e) => update('missingThresholdPct', Number(e.target.value))}
              className="w-full accent-[#1D4ED8]"
            />
          </div>

          {/* Boolean Flags */}
          <div className="space-y-2 pt-1">
            {([
              ['dropIdColumns', 'Drop ID / UUID / Index columns'],
              ['capOutliersIqr', 'Cap outliers via 1.5×IQR'],
              ['standardizeDates', 'Standardize dates to ISO 8601'],
              ['normalizeUnits', 'Normalize mixed units'],
              ['standardizeCasing', 'Fix casing & abbreviations'],
            ] as [keyof CleaningConfig, string][]).map(([key, label]) => (
              <label key={key} className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(config[key])}
                  onChange={(e) => update(key, e.target.checked)}
                  className="rounded border-slate-300 text-[#1D4ED8] focus:ring-[#1D4ED8]"
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </section>

        {/* Active Format Summary */}
        <section className="border-t border-slate-100 pt-4 text-[11px] text-slate-500 space-y-1">
          <div className="font-semibold text-slate-700">Round-Trip Engine</div>
          <div>
            In: <span className="font-mono text-slate-800">{FORMAT_META[dataset.format].extension}</span> · Out:{' '}
            <span className="font-mono text-slate-800">{FORMAT_META[dataset.format].extension}</span>
          </div>
          <div className="truncate" title={FORMAT_META[dataset.format].pythonReader}>
            {FORMAT_META[dataset.format].pythonReader}
          </div>
        </section>
      </div>
    </aside>
  );
}
