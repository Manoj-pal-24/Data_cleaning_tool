import { useState } from 'react';
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Clock,
  Download,
  FileCode2,
  Loader2,
  Play,
  RotateCcw,
  ShieldCheck,
  Table2,
} from 'lucide-react';
import { FORMAT_META } from '../lib/fileIO';
import type { CleaningResult, FileFormat, RawDataset } from '../types/pipeline';

export type StepStatus = 'pending' | 'processing' | 'done';

export interface StepProgressState {
  status: StepStatus;
  progress: number; // 0 to 100
  durationMs?: number;
}

interface InteractivePipelineBoardProps {
  dataset: RawDataset;
  result: CleaningResult;
  stepStates: Record<number, StepProgressState>;
  isPipelineRunning: boolean;
  activeProcessingStep: number | null;
  onStartCleaning: () => void;
  onSkipToComplete: () => void;
  onExportFormat: (fmt: FileFormat) => void;
  exporting: boolean;
  onNavigateTab: (tab: 'audit' | 'python' | 'data') => void;
}

export function InteractivePipelineBoard({
  dataset,
  result,
  stepStates,
  isPipelineRunning,
  activeProcessingStep,
  onStartCleaning,
  onSkipToComplete,
  onExportFormat,
  exporting,
  onNavigateTab,
}: InteractivePipelineBoardProps) {
  const [expandedStep, setExpandedStep] = useState<number | null>(null);

  const completedCount = result.stages.filter(
    (s) => stepStates[s.stageNumber]?.status === 'done',
  ).length;
  const allDone = completedCount === 6 && !isPipelineRunning;

  const overallProgress = Math.round(
    result.stages.reduce((sum, s) => sum + (stepStates[s.stageNumber]?.progress ?? 0), 0) / 6,
  );

  const allFormats: FileFormat[] = ['csv', 'xlsx', 'json', 'pdf', 'docx'];

  const totalNullsBefore = result.columnStats
    .filter((s) => s.type !== 'dropped' && s.type !== 'id')
    .reduce((acc, s) => acc + s.nullCountBefore, 0);
  const totalNullsAfter = result.columnStats
    .filter((s) => s.type !== 'dropped' && s.type !== 'id')
    .reduce((acc, s) => acc + s.nullCountAfter, 0);

  const currentStageObj = activeProcessingStep
    ? result.stages.find((s) => s.stageNumber === activeProcessingStep)
    : null;

  return (
    <div className="space-y-5">
      {/* Live Status Header Banner */}
      <div className="rounded-xl bg-gradient-to-br from-[#0B1F3A] via-[#102A4C] to-[#133A68] text-white p-5 sm:p-6 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
          <div className="space-y-1.5 min-w-0">
            <div className="flex items-center gap-2.5 text-xs font-medium">
              {isPipelineRunning ? (
                <span className="inline-flex items-center gap-1.5 text-sky-300">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Status: Cleaning in progress (Step {activeProcessingStep ?? 1} of 6)
                </span>
              ) : allDone ? (
                <span className="inline-flex items-center gap-1.5 text-emerald-300">
                  <Check className="w-4 h-4 stroke-[2.5]" />
                  Status: Cleaning Complete — All 6 steps done
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-slate-300">
                  <Clock className="w-3.5 h-3.5" />
                  Status: Ready to run ({completedCount}/6 steps done)
                </span>
              )}
            </div>
            <h2 className="font-display text-lg sm:text-xl font-bold tracking-tight text-white">
              {isPipelineRunning && currentStageObj
                ? `Running Step ${currentStageObj.stageNumber}: ${currentStageObj.title}`
                : allDone
                  ? `Cleaned ${dataset.fileName} Successfully`
                  : 'Automated 6-Stage Cleaning Status'}
            </h2>
            <p className="text-xs sm:text-sm text-slate-300 leading-relaxed max-w-2xl">
              {isPipelineRunning
                ? 'Each stage opens its live loading bar while processing and automatically displays a green right mark when finished.'
                : allDone
                  ? `Output reconstructed as ${result.exportFileName} (${result.cleanedRows.length} rows × ${result.cleanedColumns.length} columns). Click any step below to inspect before/after changes.`
                  : 'Watch each stage process sequentially with live loading bars and automatic completion checkmarks.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {isPipelineRunning ? (
              <button
                type="button"
                onClick={onSkipToComplete}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-white/15 text-white border border-white/25 rounded-lg hover:bg-white/25 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                Finish Immediately
              </button>
            ) : (
              <button
                type="button"
                onClick={onStartCleaning}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-white text-[#0B1F3A] rounded-lg hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {allDone ? (
                  <>
                    <RotateCcw className="w-3.5 h-3.5" />
                    Re-run Cleaning
                  </>
                ) : (
                  <>
                    <Play className="w-3.5 h-3.5 fill-current" />
                    Start Cleaning
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        {/* Overall Pipeline Loading Bar */}
        <div className="mt-5 pt-4 border-t border-white/15">
          <div className="flex items-center justify-between text-xs mb-2">
            <span className="font-medium text-slate-200">
              {isPipelineRunning
                ? `Overall Cleaning Progress — ${completedCount} of 6 steps finished`
                : allDone
                  ? 'Overall Cleaning Progress — 6 of 6 steps finished'
                  : `Overall Cleaning Progress — ${completedCount} of 6 steps finished`}
            </span>
            <span className="font-mono font-semibold text-white tabular-nums">
              {overallProgress}%
            </span>
          </div>
          <div className="h-2.5 bg-white/15 rounded-full overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-150 ease-out ${
                allDone ? 'bg-emerald-400' : 'bg-sky-400'
              }`}
              style={{ width: `${overallProgress}%` }}
            />
          </div>

          {/* 6-Step Live Status Rail */}
          <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 mt-4">
            {result.stages.map((stage) => {
              const st = stepStates[stage.stageNumber] ?? { status: 'pending', progress: 0 };
              return (
                <button
                  key={stage.stageNumber}
                  type="button"
                  onClick={() => {
                    setExpandedStep(stage.stageNumber);
                    document
                      .getElementById(`pipeline-step-card-${stage.stageNumber}`)
                      ?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                  }}
                  className={`text-left px-2.5 py-2 rounded-lg border transition-all cursor-pointer ${
                    st.status === 'done'
                      ? 'bg-emerald-500/20 border-emerald-400/60 text-white'
                      : st.status === 'processing'
                        ? 'bg-sky-500/25 border-sky-300 text-white'
                        : 'bg-white/5 border-white/10 text-slate-300 hover:bg-white/10'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-mono text-[11px] font-semibold">
                      0{stage.stageNumber}
                    </span>
                    {st.status === 'done' && (
                      <Check className="w-3.5 h-3.5 text-emerald-300 stroke-[2.5] animate-check-pop" />
                    )}
                    {st.status === 'processing' && (
                      <Loader2 className="w-3 h-3 text-sky-300 animate-spin" />
                    )}
                  </div>
                  <div className="text-[11px] font-medium truncate mt-0.5">
                    {st.status === 'done'
                      ? 'Done'
                      : st.status === 'processing'
                        ? `${Math.round(st.progress)}%`
                        : 'Waiting'}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Completion Action Banner */}
      {allDone && (
        <div className="animate-stage-reveal rounded-xl bg-emerald-50 border border-emerald-200 px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-8 h-8 rounded-full bg-emerald-600 text-white flex items-center justify-center shrink-0 mt-0.5 animate-check-pop">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-display text-sm font-semibold text-emerald-950">
                All 6 Stages Complete — Dataset Ready
              </h3>
              <p className="text-xs text-emerald-800 mt-0.5">
                Your cleaned file <span className="font-mono font-semibold">{result.exportFileName}</span>{' '}
                is ready to download in the exact original format, along with the Markdown audit and Python script.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onNavigateTab('python')}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white border border-emerald-300 text-emerald-900 rounded-lg hover:bg-emerald-100/60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileCode2 className="w-3.5 h-3.5" />
              Python Script
            </button>
            <button
              type="button"
              disabled={exporting}
              onClick={() => onExportFormat(dataset.format)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Download .{dataset.format.toUpperCase()}
            </button>
          </div>
        </div>
      )}

      {/* All 6 Visible Stage Cards with Live Loading Bar & Automatic Checkmark */}
      <div className="space-y-3">
        {result.stages.map((stage) => {
          const st = stepStates[stage.stageNumber] ?? { status: 'pending', progress: 0 };
          const isProcessing = st.status === 'processing';
          const isDone = st.status === 'done';
          const isPending = st.status === 'pending';
          const isExpanded = expandedStep === stage.stageNumber;

          return (
            <div
              key={stage.stageNumber}
              id={`pipeline-step-card-${stage.stageNumber}`}
              className={`rounded-xl border transition-all duration-200 bg-white overflow-hidden ${
                isDone
                  ? 'border-emerald-300 shadow-[0_1px_3px_rgba(5,150,105,0.08)]'
                  : isProcessing
                    ? 'border-[#1D4ED8] ring-2 ring-[#1D4ED8]/15 shadow-sm'
                    : 'border-slate-200'
              }`}
            >
              {/* Stage Header */}
              <button
                type="button"
                disabled={isPending}
                onClick={() => setExpandedStep(isExpanded ? null : stage.stageNumber)}
                className={`w-full text-left px-4 sm:px-5 py-4 flex items-center gap-4 transition-colors ${
                  isPending ? 'cursor-default opacity-70' : 'cursor-pointer hover:bg-slate-50/50'
                }`}
              >
                {/* Automatic Status Circle: Waiting -> Spinner -> Green Right Mark */}
                <div
                  aria-label={
                    isDone
                      ? `Step ${stage.stageNumber} completed`
                      : isProcessing
                        ? `Step ${stage.stageNumber} processing`
                        : `Step ${stage.stageNumber} waiting`
                  }
                  className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 transition-all border-2 ${
                    isDone
                      ? 'bg-emerald-600 border-emerald-600 text-white'
                      : isProcessing
                        ? 'bg-[#EFF6FF] border-[#1D4ED8] text-[#1D4ED8]'
                        : 'bg-slate-50 border-slate-200 text-slate-400'
                  }`}
                >
                  {isDone ? (
                    <Check className="w-4 h-4 stroke-[3] animate-check-pop" />
                  ) : isProcessing ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <span className="font-mono text-xs font-semibold">{stage.stageNumber}</span>
                  )}
                </div>

                {/* Title, Live Status Text, Summary */}
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span
                      className={`font-mono text-xs font-semibold ${
                        isDone
                          ? 'text-emerald-700'
                          : isProcessing
                            ? 'text-[#1D4ED8]'
                            : 'text-slate-500'
                      }`}
                    >
                      Step {stage.stageNumber}
                    </span>
                    <span aria-hidden="true" className="text-slate-300">·</span>
                    <h3
                      className={`font-display text-sm font-semibold ${
                        isDone
                          ? 'text-emerald-950'
                          : isProcessing
                            ? 'text-[#0B1F3A]'
                            : 'text-slate-700'
                      }`}
                    >
                      {stage.title}
                    </h3>
                    <span aria-hidden="true" className="text-slate-300 hidden sm:inline">·</span>
                    <span
                      className={`text-[11px] font-semibold ${
                        isDone
                          ? 'text-emerald-700'
                          : isProcessing
                            ? 'text-[#1D4ED8]'
                            : 'text-slate-400'
                      }`}
                    >
                      {isDone
                        ? `Done${st.durationMs ? ` (${(st.durationMs / 1000).toFixed(1)}s)` : ''}`
                        : isProcessing
                          ? `Processing ${Math.round(st.progress)}%`
                          : 'Waiting'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 mt-0.5 truncate sm:whitespace-normal">
                    {stage.summary}
                  </p>
                </div>

                {/* Metric & Expand Affordance */}
                <div className="flex items-center gap-3 shrink-0">
                  <div className="text-right hidden sm:block">
                    <div className="text-[10px] font-medium text-slate-400">
                      {stage.metricLabel}
                    </div>
                    <div
                      className={`font-mono text-xs font-semibold tabular-nums ${
                        isDone
                          ? 'text-emerald-700'
                          : isProcessing
                            ? 'text-[#1D4ED8]'
                            : 'text-slate-400'
                      }`}
                    >
                      {isDone ? stage.metricValue : isProcessing ? 'Running...' : '—'}
                    </div>
                  </div>
                  {!isPending && (
                    <div className="w-7 h-7 rounded-md bg-slate-50 border border-slate-200 flex items-center justify-center text-slate-500">
                      {isExpanded ? (
                        <ChevronUp className="w-4 h-4" />
                      ) : (
                        <ChevronDown className="w-4 h-4" />
                      )}
                    </div>
                  )}
                </div>
              </button>

              {/* OPEN LOADING BAR WHILE PROCESSING (and completed subtle strip on done) */}
              {isProcessing && (
                <div className="animate-stage-reveal px-4 sm:px-5 pb-4 pt-1 border-t border-blue-100 bg-[#EFF6FF]/60 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-[#1E40AF]">
                      {stage.actions[0] ?? 'Applying transformation rules...'}
                    </span>
                    <span className="font-mono font-semibold text-[#1D4ED8] tabular-nums">
                      {Math.round(st.progress)}%
                    </span>
                  </div>
                  <div className="h-2.5 w-full bg-blue-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#1D4ED8] rounded-full transition-all duration-100 ease-linear"
                      style={{ width: `${st.progress}%` }}
                    />
                  </div>
                </div>
              )}

              {/* Expanded Detailed Transformation Snapshot (available once step is done or while inspecting) */}
              {isExpanded && !isPending && !isProcessing && (
                <div className="animate-stage-reveal border-t border-slate-100 bg-slate-50/70 px-4 sm:px-5 py-4 space-y-4">
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                    <div className="lg:col-span-5 space-y-2">
                      <div className="text-[11px] font-semibold text-slate-500">
                        Completed Operations
                      </div>
                      <ul className="space-y-1.5">
                        {stage.actions.map((action, idx) => (
                          <li
                            key={idx}
                            className="text-xs text-slate-700 leading-relaxed flex items-start gap-2"
                          >
                            <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                            <span>{action}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div className="lg:col-span-7 space-y-2">
                      <div className="text-[11px] font-semibold text-slate-500">
                        Before → After Snapshot
                      </div>
                      {stage.examples.length === 0 ? (
                        <div className="text-xs text-slate-500 bg-white border border-slate-200 rounded-lg px-3.5 py-3">
                          No anomalies required modification in this stage for the current configuration.
                        </div>
                      ) : (
                        <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100 overflow-hidden">
                          {stage.examples.map((ex, i) => (
                            <div
                              key={i}
                              className="px-3.5 py-2.5 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 text-xs"
                            >
                              <div className="min-w-0">
                                <span className="font-mono font-semibold text-slate-900">
                                  {ex.column}
                                </span>
                                <span className="text-[11px] text-slate-500 ml-2 hidden sm:inline">
                                  {ex.note}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5 font-mono text-[11px] shrink-0">
                                <span className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 line-through max-w-[110px] truncate">
                                  {ex.before}
                                </span>
                                <ArrowRight className="w-3 h-3 text-slate-400 shrink-0" />
                                <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 font-semibold max-w-[130px] truncate">
                                  {ex.after}
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>

                  {stage.stageNumber === 4 && (
                    <div className="bg-white border border-slate-200 rounded-lg p-3.5 space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-slate-800">
                          Leakage-Free Fitting Partition
                        </span>
                        <span className="font-mono text-slate-600 tabular-nums">
                          {result.splitStats.trainRows} train ({result.splitStats.trainRatioPct}%) ·{' '}
                          {result.splitStats.testRows} test ({100 - result.splitStats.trainRatioPct}%)
                        </span>
                      </div>
                      <div className="h-3 rounded-full overflow-hidden flex bg-slate-100">
                        <div
                          className="h-full bg-[#1D4ED8]"
                          style={{ width: `${result.splitStats.trainRatioPct}%` }}
                        />
                        <div
                          className="h-full bg-slate-300"
                          style={{ width: `${100 - result.splitStats.trainRatioPct}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {stage.stageNumber === 5 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="bg-white border border-slate-200 rounded-lg px-3.5 py-2.5 flex items-center justify-between text-xs">
                        <span className="text-slate-600">Feature Nulls Remaining</span>
                        <span className="font-mono font-semibold tabular-nums text-emerald-700">
                          {totalNullsBefore} → {totalNullsAfter}
                        </span>
                      </div>
                      <div className="bg-white border border-slate-200 rounded-lg px-3.5 py-2.5 flex items-center justify-between text-xs">
                        <span className="text-slate-600">Extreme Outliers Winsorized</span>
                        <span className="font-mono font-semibold tabular-nums text-amber-700">
                          {result.outliersCapped} capped (0 rows dropped)
                        </span>
                      </div>
                    </div>
                  )}

                  {stage.stageNumber === 6 && (
                    <div className="bg-white border border-slate-200 rounded-lg p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
                        <span className="text-slate-500">Export formats:</span>
                        {allFormats.map((fmt) => (
                          <button
                            key={fmt}
                            type="button"
                            disabled={exporting}
                            onClick={() => onExportFormat(fmt)}
                            className={`font-medium hover:underline cursor-pointer ${
                              fmt === dataset.format
                                ? 'text-[#1D4ED8] font-semibold'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            {FORMAT_META[fmt].extension.toUpperCase()}
                            {fmt === dataset.format ? ' (original)' : ''}
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        disabled={exporting}
                        onClick={() => onExportFormat(dataset.format)}
                        className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-[#1D4ED8] text-white rounded-md hover:bg-[#1E40AF] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Download {result.exportFileName}
                      </button>
                    </div>
                  )}

                  <div className="pt-2 border-t border-slate-200/80 flex flex-wrap items-center gap-4 text-xs">
                    <button
                      type="button"
                      onClick={() => onNavigateTab('data')}
                      className="inline-flex items-center gap-1 font-medium text-slate-600 hover:text-[#1D4ED8] cursor-pointer"
                    >
                      <Table2 className="w-3.5 h-3.5" />
                      Inspect in Data Grid
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigateTab('audit')}
                      className="inline-flex items-center gap-1 font-medium text-slate-600 hover:text-[#1D4ED8] cursor-pointer"
                    >
                      <ClipboardList className="w-3.5 h-3.5" />
                      View Audit Row
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
