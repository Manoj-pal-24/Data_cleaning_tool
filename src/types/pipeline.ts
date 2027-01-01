export type FileFormat = 'csv' | 'xlsx' | 'json' | 'pdf' | 'docx';

export type CellValue = string | number | boolean | null | undefined;
export type DataRow = Record<string, CellValue>;

export interface RawDataset {
  fileName: string;
  format: FileFormat;
  columns: string[];
  rows: DataRow[];
  extractionMethod: string;
  extractionNotes: string[];
  sourceLabel: string;
  rawRowCountBeforeHeaderCleanup?: number;
  sheetName?: string;
  pageCount?: number;
  tableCount?: number;
}

export type NumericImputeStrategy = 'auto' | 'median' | 'mean';
export type CategoricalImputeStrategy = 'unknown' | 'mode';

export interface CleaningConfig {
  targetColumn: string | null;
  dropIdColumns: boolean;
  missingThresholdPct: number;
  trainSplitPct: number;
  numericImpute: NumericImputeStrategy;
  categoricalImpute: CategoricalImputeStrategy;
  capOutliersIqr: boolean;
  standardizeDates: boolean;
  normalizeUnits: boolean;
  standardizeCasing: boolean;
}

export type ChangeKind = 'cleaned' | 'imputed' | 'capped' | 'unit' | 'date' | 'case';

export interface CellDiff {
  before: string;
  after: string;
  kind: ChangeKind;
  reason: string;
}

export interface ColumnAuditEntry {
  columnName: string;
  sourceIssue: string;
  cleaningAction: string;
  why: string;
  stage: number;
  dropped: boolean;
  inferredType: 'numeric' | 'date' | 'categorical' | 'id' | 'target' | 'dropped';
  affectedCells: number;
}

export interface ColumnStats {
  name: string;
  type: 'numeric' | 'date' | 'categorical' | 'id' | 'dropped';
  nullCountBefore: number;
  nullCountAfter: number;
  uniqueBefore: number;
  uniqueAfter: number;
  imputeMethod?: string;
  imputeValue?: string;
  iqrLower?: number;
  iqrUpper?: number;
  outliersCapped: number;
  skewness?: number;
  unitNormalizedTo?: string;
  droppedReason?: string;
}

export interface StageExample {
  column: string;
  before: string;
  after: string;
  note: string;
}

export interface StageSummary {
  stageNumber: number;
  title: string;
  summary: string;
  actions: string[];
  metricLabel: string;
  metricValue: string;
  examples: StageExample[];
}

export interface SplitStats {
  totalCleanableRows: number;
  trainRows: number;
  testRows: number;
  trainRatioPct: number;
  fittedOn: string;
}

export interface TailoredSchemaHints {
  idColumns: string[];
  constantColumns: string[];
  highMissingColumns: string[];
  currencyColumns: string[];
  percentColumns: string[];
  dateColumns: string[];
  unitColumns: { column: string; targetUnit: string }[];
  categoricalColumns: string[];
  numericColumns: string[];
  medianImputeColumns: string[];
  meanImputeColumns: string[];
  valueReplacements: Record<string, Record<string, string>>;
}

export interface CleaningResult {
  originalColumns: string[];
  cleanedColumns: string[];
  droppedColumns: { name: string; reason: string }[];
  originalRows: DataRow[];
  cleanedRows: DataRow[];
  /** Parallel to cleanedRows: maps columnName -> CellDiff */
  cellDiffs: Record<number, Record<string, CellDiff>>;
  auditEntries: ColumnAuditEntry[];
  columnStats: ColumnStats[];
  stages: StageSummary[];
  splitStats: SplitStats;
  duplicatesRemoved: number;
  targetRowsDropped: number;
  cellsImputed: number;
  outliersCapped: number;
  valuesStandardized: number;
  hints: TailoredSchemaHints;
  exportFileName: string;
  exportEngine: string;
}

