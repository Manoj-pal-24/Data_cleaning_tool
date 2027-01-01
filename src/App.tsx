import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { AuditView } from './components/AuditView';
import { ConfigSidebar } from './components/ConfigSidebar';
import { DataGridView } from './components/DataGridView';
import {
  InteractivePipelineBoard,
  type StepProgressState,
} from './components/InteractivePipelineBoard';
import { PythonScriptView } from './components/PythonScriptView';
import { detectDefaultTargetColumn, runCleaningPipeline } from './lib/cleaningEngine';
import { exportSameFormat, FORMAT_META, loadAnyFormat } from './lib/fileIO';
import type { CleaningConfig, FileFormat, RawDataset } from './types/pipeline';

type ActiveTab = 'pipeline' | 'audit' | 'python' | 'data';

const STEP_DURATIONS_MS: Record<number, number> = {
  1: 520,
  2: 680,
  3: 720,
  4: 580,
  5: 760,
  6: 520,
};

function makePendingStates(): Record<number, StepProgressState> {
  return {
    1: { status: 'pending', progress: 0 },
    2: { status: 'pending', progress: 0 },
    3: { status: 'pending', progress: 0 },
    4: { status: 'pending', progress: 0 },
    5: { status: 'pending', progress: 0 },
    6: { status: 'pending', progress: 0 },
  };
}

function makeDoneStates(): Record<number, StepProgressState> {
  const out: Record<number, StepProgressState> = {};
  for (let i = 1; i <= 6; i++) {
    out[i] = { status: 'done', progress: 100, durationMs: STEP_DURATIONS_MS[i] };
  }
  return out;
}

function defaultConfigFor(targetColumn: string | null): CleaningConfig {
  return {
    targetColumn,
    dropIdColumns: true,
    missingThresholdPct: 80,
    trainSplitPct: 80,
    numericImpute: 'auto',
    categoricalImpute: 'unknown',
    capOutliersIqr: true,
    standardizeDates: true,
    normalizeUnits: true,
    standardizeCasing: true,
  };
}

export default function App() {
  const [dataset, setDataset] = useState<RawDataset>({
    fileName: 'No dataset uploaded',
    format: 'csv',
    columns: [],
    rows: [],
    extractionMethod: 'Waiting for a user-uploaded dataset.',
    extractionNotes: ['Upload a CSV, XLSX, JSON, PDF, or DOCX file to begin.'],
    sourceLabel: 'Waiting for input',
  });
  const [config, setConfig] = useState<CleaningConfig>(() =>
    defaultConfigFor(null),
  );
  const [activeTab, setActiveTab] = useState<ActiveTab>('pipeline');
  const [loadingFile, setLoadingFile] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [exportToast, setExportToast] = useState<string | null>(null);

  // Live step-by-step cleaning progress state
  const [stepStates, setStepStates] = useState<Record<number, StepProgressState>>(makePendingStates);
  const [isPipelineRunning, setIsPipelineRunning] = useState(false);
  const [activeProcessingStep, setActiveProcessingStep] = useState<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const runIdRef = useRef(0);
  const hasDataset = dataset.rows.length > 0;

  const result = useMemo(() => runCleaningPipeline(dataset, config), [dataset, config]);

  const stopAnimation = useCallback(() => {
    runIdRef.current += 1;
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const startCleaningSequence = useCallback(() => {
    if (dataset.rows.length === 0) return;
    stopAnimation();
    const myRunId = runIdRef.current;

    setStepStates(makePendingStates());
    setIsPipelineRunning(true);
    setActiveProcessingStep(1);

    const runStep = (stepNum: number) => {
      if (runIdRef.current !== myRunId) return;
      if (stepNum > 6) {
        setActiveProcessingStep(null);
        setIsPipelineRunning(false);
        return;
      }

      const duration = STEP_DURATIONS_MS[stepNum];
      const startTime = performance.now();
      setActiveProcessingStep(stepNum);
      setStepStates((prev) => ({
        ...prev,
        [stepNum]: { status: 'processing', progress: 0 },
      }));

      const tick = (now: number) => {
        if (runIdRef.current !== myRunId) return;
        const elapsed = now - startTime;
        const pct = Math.min(100, (elapsed / duration) * 100);

        if (pct < 100) {
          setStepStates((prev) => ({
            ...prev,
            [stepNum]: { status: 'processing', progress: pct },
          }));
          rafRef.current = requestAnimationFrame(tick);
        } else {
          setStepStates((prev) => ({
            ...prev,
            [stepNum]: { status: 'done', progress: 100, durationMs: duration },
          }));
          runStep(stepNum + 1);
        }
      };

      rafRef.current = requestAnimationFrame(tick);
    };

    runStep(1);
  }, [dataset.rows.length, stopAnimation]);

  const handleSkipToComplete = useCallback(() => {
    stopAnimation();
    setStepStates(makeDoneStates());
    setActiveProcessingStep(null);
    setIsPipelineRunning(false);
  }, [stopAnimation]);

  // Only animate the cleaning pipeline after a real user dataset is loaded.
  useEffect(() => {
    return () => stopAnimation();
  }, [stopAnimation]);

  const completedCount = useMemo(
    () => Object.values(stepStates).filter((s) => s.status === 'done').length,
    [stepStates],
  );

  const handleConfigChange = (next: CleaningConfig) => {
    setConfig(next);
  };

  const handleFileSelected = async (file: File) => {
    setLoadingFile(true);
    setErrorMsg(null);
    try {
      const parsed = await loadAnyFormat(file);
      const inferredTarget = detectDefaultTargetColumn(parsed.columns, parsed.rows);
      setDataset(parsed);
      setConfig(defaultConfigFor(inferredTarget));
      setActiveTab('pipeline');
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Unable to parse the uploaded file. Please try another CSV, XLSX, JSON, PDF, or DOCX file.',
      );
    } finally {
      setLoadingFile(false);
    }
  };

  const handleExportFormat = async (fmt: FileFormat) => {
    setExporting(true);
    setErrorMsg(null);
    try {
      const savedName = await exportSameFormat(
        result.cleanedColumns,
        result.cleanedRows,
        dataset.fileName,
        fmt,
      );
      setExportToast(`Saved ${savedName}`);
      setTimeout(() => setExportToast(null), 2800);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Export failed.');
    } finally {
      setExporting(false);
    }
  };

  const navTabs: { id: ActiveTab; label: string }[] = [
    { id: 'pipeline', label: 'Cleaning Status' },
    { id: 'audit', label: 'Audit Table' },
    { id: 'python', label: 'Python Script' },
    { id: 'data', label: 'Data Grid' },
  ];

  return (
    <div className="app-shell min-h-screen flex flex-col text-[#0B192C]">
      {/* Strict 3-zone Top Bar Contract */}
      <header className="sticky top-0 z-30 h-16 bg-white/80 backdrop-blur-xl border-b border-white/70 px-4 lg:px-6 flex items-center justify-between gap-8 shadow-[0_8px_30px_rgba(67,56,202,0.06)]">
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            setActiveTab('pipeline');
          }}
          className="font-display text-base font-bold tracking-tight text-[#0B1F3A] whitespace-nowrap shrink-0"
        >
          TableForge
        </a>

        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
          {navTabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                disabled={!hasDataset}
                onClick={() => setActiveTab(tab.id)}
                className={`py-4 border-b-2 transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer ${
                  active
                    ? 'border-[#1D4ED8] text-[#0B1F3A] font-semibold'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center shrink-0">
          <button
            type="button"
            disabled={!hasDataset || exporting || isPipelineRunning}
            onClick={() => handleExportFormat(dataset.format)}
            className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white rounded-lg disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              completedCount === 6 && !isPipelineRunning
                ? 'bg-emerald-600 hover:bg-emerald-700'
                : 'bg-[#1D4ED8] hover:bg-[#1E40AF]'
            }`}
          >
            {isPipelineRunning ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            {isPipelineRunning
              ? `Cleaning (${completedCount}/6)`
              : exporting
                ? 'Exporting...'
                : `Export .${dataset.format.toUpperCase()}`}
          </button>
        </div>
      </header>

      {/* Mobile Tab Bar */}
      <div className="md:hidden bg-white border-b border-slate-200 px-3 flex items-center gap-1 overflow-x-auto">
        {navTabs.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              disabled={!hasDataset}
              onClick={() => setActiveTab(tab.id)}
              className={`px-3 py-2.5 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 disabled:cursor-not-allowed ${
                active
                  ? 'border-[#1D4ED8] text-[#0B1F3A] font-semibold'
                  : 'border-transparent text-slate-600'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Main Split Workspace */}
      <div className="flex-1 flex flex-col lg:flex-row min-h-0">
        <ConfigSidebar
          dataset={dataset}
          config={config}
          loadingFile={loadingFile}
          errorMsg={errorMsg}
          checkedCount={completedCount}
          onFileSelected={handleFileSelected}
          onConfigChange={handleConfigChange}
          onResetConfig={() => {
            const inferred = detectDefaultTargetColumn(dataset.columns, dataset.rows);
            setConfig(defaultConfigFor(inferred));
          }}
        />

        <main className="flex-1 min-w-0 px-4 sm:px-6 lg:px-8 py-6 space-y-6">
          {/* Active File Context + Toast */}
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
            <div className="min-w-0">
              <h1 className="font-display text-xl sm:text-2xl font-bold text-[#0B1F3A] tracking-tight truncate">
                {dataset.fileName}
              </h1>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 mt-1">
                <span>{FORMAT_META[dataset.format].label} round-trip</span>
                <span aria-hidden="true">·</span>
                <span>{dataset.sourceLabel}</span>
                {config.targetColumn && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      Target: <span className="font-mono text-slate-800">{config.targetColumn}</span>
                    </span>
                  </>
                )}
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">
                  {config.trainSplitPct}/{100 - config.trainSplitPct} split guard
                </span>
              </div>
            </div>

            {exportToast && (
              <div className="text-xs font-semibold text-emerald-700 whitespace-nowrap shrink-0">
                {exportToast}
              </div>
            )}
          </div>

          {/* Summary KPI Strip */}
          {hasDataset && (
          <div className="grid grid-cols-2 md:grid-cols-5 bg-white/85 backdrop-blur border border-white/80 rounded-2xl shadow-[0_12px_35px_rgba(79,70,229,0.08)] divide-y md:divide-y-0 md:divide-x divide-violet-50">
            <div className="px-4 py-3.5">
              <div className="text-[11px] font-medium text-slate-500">Rows Ready</div>
              <div className="font-mono text-lg font-semibold text-slate-900 tabular-nums mt-0.5">
                {result.cleanedRows.length}
                <span className="text-xs font-normal text-slate-400 ml-1">
                  / {result.originalRows.length}
                </span>
              </div>
            </div>
            <div className="px-4 py-3.5">
              <div className="text-[11px] font-medium text-slate-500">Columns Kept</div>
              <div className="font-mono text-lg font-semibold text-slate-900 tabular-nums mt-0.5">
                {result.cleanedColumns.length}
                <span className="text-xs font-normal text-slate-400 ml-1">
                  / {result.originalColumns.length}
                </span>
              </div>
            </div>
            <div className="px-4 py-3.5">
              <div className="text-[11px] font-medium text-slate-500">Duplicates &amp; Target Drops</div>
              <div className="font-mono text-lg font-semibold text-rose-700 tabular-nums mt-0.5">
                {result.duplicatesRemoved + result.targetRowsDropped}
                <span className="text-xs font-normal text-slate-400 ml-1">rows</span>
              </div>
            </div>
            <div className="px-4 py-3.5">
              <div className="text-[11px] font-medium text-slate-500">Cells Imputed / Cleaned</div>
              <div className="font-mono text-lg font-semibold text-[#1D4ED8] tabular-nums mt-0.5">
                {result.cellsImputed + result.valuesStandardized}
              </div>
            </div>
            <div className="px-4 py-3.5 col-span-2 md:col-span-1">
              <div className="text-[11px] font-medium text-slate-500">Outliers Capped (IQR)</div>
              <div className="font-mono text-lg font-semibold text-amber-700 tabular-nums mt-0.5">
                {result.outliersCapped}
              </div>
            </div>
          </div>
          )}

          {/* Active Workspace View */}
          {!hasDataset && activeTab === 'pipeline' && (
            <div className="min-h-[260px] rounded-2xl border border-slate-200 bg-white/70 flex items-center justify-center px-6">
              <p className="text-sm text-slate-500">
                Upload a dataset from <span className="font-semibold text-slate-700">Source Dataset</span> to begin.
              </p>
            </div>
          )}
          {hasDataset && activeTab === 'pipeline' && (
            <InteractivePipelineBoard
              dataset={dataset}
              result={result}
              stepStates={stepStates}
              isPipelineRunning={isPipelineRunning}
              activeProcessingStep={activeProcessingStep}
              onStartCleaning={startCleaningSequence}
              onSkipToComplete={handleSkipToComplete}
              onExportFormat={handleExportFormat}
              exporting={exporting}
              onNavigateTab={(tab) => setActiveTab(tab)}
            />
          )}
          {activeTab === 'audit' && <AuditView result={result} fileName={dataset.fileName} />}
          {activeTab === 'python' && (
            <PythonScriptView dataset={dataset} config={config} result={result} />
          )}
          {activeTab === 'data' && (
            <DataGridView result={result} targetColumn={config.targetColumn} />
          )}
        </main>
      </div>
    </div>
  );
}
