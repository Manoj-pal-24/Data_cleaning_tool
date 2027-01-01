import { FORMAT_META, getExportFileName } from './fileIO';
import type {
  CellDiff,
  CellValue,
  CleaningConfig,
  CleaningResult,
  ColumnAuditEntry,
  ColumnStats,
  DataRow,
  RawDataset,
  StageSummary,
  TailoredSchemaHints,
} from '../types/pipeline';

const NULL_TOKENS = new Set([
  '',
  'null',
  'none',
  'n/a',
  'na',
  'nan',
  'nil',
  '-',
  '--',
  '?',
  'missing',
  'unknown',
  '#n/a',
  'undefined',
]);

const ID_NAME_REGEX =
  /^(row_?id|id|uuid|guid|index|idx|record_?id|txn_?id|transaction_?id|invoice_?id|order_?id|emp_?id|employee_?id|patient_?id|sample_?id|unnamed:?\s*\d*)$/i;

const TARGET_HINT_REGEX =
  /(target|label|churn|price|salary|bonus|revenue|profit|outcome|default|diagnosis|score|cost|sale_?price|amount_?due|risk|survived|status_?flag)/i;

const TYPO_ALIAS_MAP: Record<string, string> = {
  ny: 'New York',
  'n.y.': 'New York',
  nyc: 'New York',
  'new york city': 'New York',
  'new yrk': 'New York',
  ca: 'California',
  calif: 'California',
  sf: 'San Francisco',
  'san fran': 'San Francisco',
  's.f.': 'San Francisco',
  la: 'Los Angeles',
  'l.a.': 'Los Angeles',
  tx: 'Texas',
  fl: 'Florida',
  il: 'Illinois',
  wa: 'Washington',
  uk: 'United Kingdom',
  'u.k.': 'United Kingdom',
  us: 'United States',
  usa: 'United States',
  'u.s.': 'United States',
  'u.s.a.': 'United States',
  blr: 'Bengaluru',
  bangalore: 'Bengaluru',
  bom: 'Mumbai',
  mum: 'Mumbai',
  del: 'Delhi',
  'new del': 'New Delhi',
  eng: 'Engineering',
  engg: 'Engineering',
  engr: 'Engineering',
  mkt: 'Marketing',
  mktg: 'Marketing',
  fin: 'Finance',
  ops: 'Operations',
  hr: 'Human Resources',
  'hum res': 'Human Resources',
  m: 'Male',
  f: 'Female',
  y: 'Yes',
  n: 'No',
  t: 'True',
};

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

interface UnitSpec {
  family: 'area' | 'mass' | 'distance' | 'length' | 'temp';
  targetUnit: string;
  toTarget: (v: number) => number;
  matches: (rawUnit: string) => boolean;
}

const UNIT_PATTERNS: UnitSpec[] = [
  // Area -> sqft
  {
    family: 'area',
    targetUnit: 'sqft',
    matches: (u) => /^(sq\s?ft|sqft|sf|ft2|ft²)$/i.test(u),
    toTarget: (v) => v,
  },
  {
    family: 'area',
    targetUnit: 'sqft',
    matches: (u) => /^(sq\s?m|sqm|m2|m²)$/i.test(u),
    toTarget: (v) => v * 10.7639,
  },
  // Mass -> kg
  {
    family: 'mass',
    targetUnit: 'kg',
    matches: (u) => /^(kg|kgs|kilogram|kilograms)$/i.test(u),
    toTarget: (v) => v,
  },
  {
    family: 'mass',
    targetUnit: 'kg',
    matches: (u) => /^(lb|lbs|pound|pounds)$/i.test(u),
    toTarget: (v) => v * 0.453592,
  },
  {
    family: 'mass',
    targetUnit: 'kg',
    matches: (u) => /^(g|gm|gms|gram|grams)$/i.test(u),
    toTarget: (v) => v / 1000,
  },
  // Distance -> km
  {
    family: 'distance',
    targetUnit: 'km',
    matches: (u) => /^(km|kms|kilometer|kilometers)$/i.test(u),
    toTarget: (v) => v,
  },
  {
    family: 'distance',
    targetUnit: 'km',
    matches: (u) => /^(mi|mile|miles)$/i.test(u),
    toTarget: (v) => v * 1.60934,
  },
  // Length -> cm
  {
    family: 'length',
    targetUnit: 'cm',
    matches: (u) => /^(cm|centimeter|centimeters)$/i.test(u),
    toTarget: (v) => v,
  },
  {
    family: 'length',
    targetUnit: 'cm',
    matches: (u) => /^(in|inch|inches)$/i.test(u),
    toTarget: (v) => v * 2.54,
  },
  {
    family: 'length',
    targetUnit: 'cm',
    matches: (u) => /^(m|meter|meters)$/i.test(u),
    toTarget: (v) => v * 100,
  },
  // Temp -> C
  {
    family: 'temp',
    targetUnit: '°C',
    matches: (u) => /^(°?c|deg\s?c|celsius)$/i.test(u),
    toTarget: (v) => v,
  },
  {
    family: 'temp',
    targetUnit: '°C',
    matches: (u) => /^(°?f|deg\s?f|fahrenheit)$/i.test(u),
    toTarget: (v) => ((v - 32) * 5) / 9,
  },
];

function isNullish(val: CellValue): boolean {
  if (val === null || val === undefined) return true;
  if (typeof val === 'number') return Number.isNaN(val);
  const cleaned = String(val).trim().toLowerCase();
  return NULL_TOKENS.has(cleaned);
}

function cleanWhitespace(val: string): string {
  return val.replace(/[\u00A0\s]+/g, ' ').trim();
}

function parseNumericToken(raw: string): {
  value: number | null;
  hadCurrency: boolean;
  hadPercent: boolean;
} {
  const trimmed = cleanWhitespace(raw);
  if (isNullish(trimmed)) return { value: null, hadCurrency: false, hadPercent: false };

  let s = trimmed;
  let isNegative = false;
  if (/^\(.*\)$/.test(s)) {
    isNegative = true;
    s = s.slice(1, -1).trim();
  }

  const hadCurrency = /[$₹€£¥]|usd|inr|eur|gbp/i.test(s);
  const hadPercent = /%/.test(s);

  s = s
    .replace(/[$₹€£¥,]/g, '')
    .replace(/\b(usd|inr|eur|gbp)\b/gi, '')
    .replace(/%/g, '')
    .replace(/\s+/g, '');

  if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(s)) {
    return { value: null, hadCurrency, hadPercent };
  }

  let num = Number(s);
  if (!Number.isFinite(num)) return { value: null, hadCurrency, hadPercent };
  if (isNegative) num = -Math.abs(num);
  return { value: num, hadCurrency, hadPercent };
}

function parseUnitToken(raw: string): { value: number; spec: UnitSpec; rawUnit: string } | null {
  const trimmed = cleanWhitespace(raw);
  const match = trimmed.match(/^([-+]?\d[\d,]*(?:\.\d+)?)\s*([a-zA-Z°²]+(?:\s?[a-zA-Z]+)?)$/);
  if (!match) return null;
  const num = Number(match[1].replace(/,/g, ''));
  if (!Number.isFinite(num)) return null;
  const rawUnit = match[2].trim();
  const spec = UNIT_PATTERNS.find((u) => u.matches(rawUnit));
  if (!spec) return null;
  return { value: spec.toTarget(num), spec, rawUnit };
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function parseDateToIso(raw: string): string | null {
  const s = cleanWhitespace(raw);
  if (isNullish(s)) return null;

  // Already ISO: YYYY-MM-DD or YYYY/MM/DD or YYYY.MM.DD
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/);
  if (m) {
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) return `${y}-${pad2(mo)}-${pad2(d)}`;
  }

  // DD-Mon-YYYY or DD Mon YYYY
  m = s.match(/^(\d{1,2})[-\s/]([A-Za-z]{3,9})[-\s/,]+(\d{4})$/);
  if (m && MONTH_MAP[m[2].toLowerCase()]) {
    const d = Number(m[1]);
    const mo = MONTH_MAP[m[2].toLowerCase()];
    const y = Number(m[3]);
    if (d >= 1 && d <= 31) return `${y}-${pad2(mo)}-${pad2(d)}`;
  }

  // Mon DD, YYYY
  m = s.match(/^([A-Za-z]{3,9})[-\s]+(\d{1,2}),?\s+(\d{4})$/);
  if (m && MONTH_MAP[m[1].toLowerCase()]) {
    const mo = MONTH_MAP[m[1].toLowerCase()];
    const d = Number(m[2]);
    const y = Number(m[3]);
    if (d >= 1 && d <= 31) return `${y}-${pad2(mo)}-${pad2(d)}`;
  }

  // Numeric slash/dash dates: MM/DD/YYYY or DD/MM/YYYY
  m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    let y = Number(m[3]);
    if (y < 100) y += 2000;
    let mo = a;
    let d = b;
    if (a > 12 && b <= 12) {
      d = a;
      mo = b;
    }
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
      return `${y}-${pad2(mo)}-${pad2(d)}`;
    }
  }

  return null;
}

function toTitleCase(str: string): string {
  return str
    .toLowerCase()
    .split(' ')
    .map((word) => {
      if (word.length === 0) return word;
      if (['of', 'and', 'the', 'in', 'for', 'to'].includes(word)) return word;
      return word[0].toUpperCase() + word.slice(1);
    })
    .join(' ')
    .replace(/^\w/, (c) => c.toUpperCase());
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

function computeMean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function computeSkewness(values: number[]): number {
  if (values.length < 3) return 0;
  const mean = computeMean(values);
  const variance = values.reduce((acc, v) => acc + (v - mean) ** 2, 0) / values.length;
  const std = Math.sqrt(variance);
  if (std === 0) return 0;
  const m3 = values.reduce((acc, v) => acc + ((v - mean) / std) ** 3, 0) / values.length;
  return m3;
}

function roundSmart(num: number, decimals = 2): number {
  if (Math.abs(num - Math.round(num)) < 1e-9) return Math.round(num);
  const factor = 10 ** decimals;
  return Math.round(num * factor) / factor;
}

function isLikelyIdColumn(name: string, values: CellValue[]): boolean {
  const cleanName = name.trim();
  if (ID_NAME_REGEX.test(cleanName)) return true;
  if (/(uuid|guid|_id$|id$)/i.test(cleanName) && !TARGET_HINT_REGEX.test(cleanName)) {
    const nonNull = values.filter((v) => !isNullish(v)).map((v) => String(v).trim());
    if (nonNull.length >= 4 && new Set(nonNull).size / nonNull.length >= 0.92) {
      return true;
    }
  }
  return false;
}

export function detectDefaultTargetColumn(columns: string[], rows: DataRow[]): string | null {
  for (let i = columns.length - 1; i >= 0; i--) {
    const c = columns[i];
    if (TARGET_HINT_REGEX.test(c) && !ID_NAME_REGEX.test(c)) return c;
  }
  // Fallback: last non-ID column
  for (let i = columns.length - 1; i >= 0; i--) {
    const c = columns[i];
    const vals = rows.map((r) => r[c]);
    if (!isLikelyIdColumn(c, vals)) return c;
  }
  return columns[columns.length - 1] ?? null;
}

/** Deterministic train index mask so UI stays stable without random flicker */
function buildTrainMask(length: number, trainRatioPct: number): boolean[] {
  const ratio = Math.min(0.95, Math.max(0.5, trainRatioPct / 100));
  const mask: boolean[] = [];
  for (let i = 0; i < length; i++) {
    // Spread test rows evenly through the dataset using golden-ratio hash
    const hash = ((i * 2654435761) >>> 0) % 1000;
    mask.push(hash < ratio * 1000);
  }
  // Ensure at least 1 train row
  if (length > 0 && !mask.some(Boolean)) mask[0] = true;
  return mask;
}

export function runCleaningPipeline(dataset: RawDataset, config: CleaningConfig): CleaningResult {
  const originalColumns = [...dataset.columns];
  const originalRows = dataset.rows.map((r) => ({ ...r }));
  const targetCol = config.targetColumn && originalColumns.includes(config.targetColumn)
    ? config.targetColumn
    : null;

  const hints: TailoredSchemaHints = {
    idColumns: [],
    constantColumns: [],
    highMissingColumns: [],
    currencyColumns: [],
    percentColumns: [],
    dateColumns: [],
    unitColumns: [],
    categoricalColumns: [],
    numericColumns: [],
    medianImputeColumns: [],
    meanImputeColumns: [],
    valueReplacements: {},
  };

  const auditMap = new Map<string, ColumnAuditEntry>();
  const droppedColumns: { name: string; reason: string }[] = [];
  const columnStatsMap = new Map<string, ColumnStats>();

  // Helper to record column issue cleanly
  const issueReasons = new Map<string, string[]>();
  const actionReasons = new Map<string, string[]>();
  const whyReasons = new Map<string, string[]>();
  const addAuditNote = (col: string, issue: string, action: string, why: string) => {
    if (!issueReasons.has(col)) issueReasons.set(col, []);
    if (!actionReasons.has(col)) actionReasons.set(col, []);
    if (!whyReasons.has(col)) whyReasons.set(col, []);
    if (!issueReasons.get(col)!.includes(issue)) issueReasons.get(col)!.push(issue);
    if (!actionReasons.get(col)!.includes(action)) actionReasons.get(col)!.push(action);
    if (!whyReasons.get(col)!.includes(why)) whyReasons.get(col)!.push(why);
  };

  // --- STAGE 2: Deduplication & Structural Column Pruning ---
  let workingRows: { data: DataRow; diffs: Record<string, CellDiff> }[] = [];
  const seenSignatures = new Set<string>();
  let duplicatesRemoved = 0;

  for (const rawRow of originalRows) {
    const sig = JSON.stringify(
      originalColumns.map((c) => (isNullish(rawRow[c]) ? '__NULL__' : cleanWhitespace(String(rawRow[c])))),
    );
    if (seenSignatures.has(sig)) {
      duplicatesRemoved++;
      continue;
    }
    seenSignatures.add(sig);
    workingRows.push({ data: { ...rawRow }, diffs: {} });
  }

  // Evaluate column-level null counts, uniqueness, and ID flags before dropping
  const keptColumns: string[] = [];
  for (const col of originalColumns) {
    const vals = workingRows.map((r) => r.data[col]);
    const nullCount = vals.filter((v) => isNullish(v)).length;
    const nullPct = vals.length > 0 ? (nullCount / vals.length) * 100 : 100;
    const nonNullNormalized = vals
      .filter((v) => !isNullish(v))
      .map((v) => cleanWhitespace(String(v)));
    const uniqueCount = new Set(nonNullNormalized).size;

    const baseStats: ColumnStats = {
      name: col,
      type: 'categorical',
      nullCountBefore: nullCount,
      nullCountAfter: nullCount,
      uniqueBefore: uniqueCount,
      uniqueAfter: uniqueCount,
      outliersCapped: 0,
    };

    if (col === targetCol) {
      keptColumns.push(col);
      columnStatsMap.set(col, baseStats);
      continue;
    }

    if (nullPct > config.missingThresholdPct) {
      hints.highMissingColumns.push(col);
      const reason = `Missingness ${nullPct.toFixed(0)}% exceeds ${config.missingThresholdPct}% threshold`;
      droppedColumns.push({ name: col, reason });
      baseStats.type = 'dropped';
      baseStats.droppedReason = reason;
      columnStatsMap.set(col, baseStats);
      auditMap.set(col, {
        columnName: col,
        sourceIssue: `${nullPct.toFixed(0)}% null or blank values`,
        cleaningAction: `Dropped column (> ${config.missingThresholdPct}% missing)`,
        why: 'High-missingness features add noise and force unreliable heavy imputation.',
        stage: 2,
        dropped: true,
        inferredType: 'dropped',
        affectedCells: nullCount,
      });
      continue;
    }

    if (uniqueCount <= 1) {
      hints.constantColumns.push(col);
      const reason = uniqueCount === 0 ? 'All values are empty' : `Constant column (only "${nonNullNormalized[0]}")`;
      droppedColumns.push({ name: col, reason });
      baseStats.type = 'dropped';
      baseStats.droppedReason = reason;
      columnStatsMap.set(col, baseStats);
      auditMap.set(col, {
        columnName: col,
        sourceIssue: uniqueCount === 0 ? '100% empty column' : `Constant value ("${nonNullNormalized[0]}")`,
        cleaningAction: 'Dropped zero-variance column',
        why: 'Constant features carry zero predictive signal for ML models.',
        stage: 2,
        dropped: true,
        inferredType: 'dropped',
        affectedCells: workingRows.length,
      });
      continue;
    }

    if (config.dropIdColumns && isLikelyIdColumn(col, vals)) {
      hints.idColumns.push(col);
      const reason = 'Non-predictive identifier column';
      droppedColumns.push({ name: col, reason });
      baseStats.type = 'id';
      baseStats.droppedReason = reason;
      columnStatsMap.set(col, baseStats);
      auditMap.set(col, {
        columnName: col,
        sourceIssue: 'Unique row/record identifier',
        cleaningAction: 'Dropped identifier column',
        why: 'IDs cause models to memorize training rows and overfit rather than generalize.',
        stage: 2,
        dropped: true,
        inferredType: 'id',
        affectedCells: workingRows.length,
      });
      continue;
    }

    keptColumns.push(col);
    columnStatsMap.set(col, baseStats);
  }

  let valuesStandardized = 0;

  // --- STAGE 2B & STAGE 3: Whitespace, Casing, Currency, Dates, Units ---
  const columnTypes = new Map<string, 'numeric' | 'date' | 'categorical'>();

  for (const col of keptColumns) {
    const nonNullRaw = workingRows
      .map((r) => r.data[col])
      .filter((v) => !isNullish(v))
      .map((v) => cleanWhitespace(String(v)));

    // 1. Check for measurement units (e.g. "120 sqm", "1,400 sqft", "72 kg", "158 lbs")
    const unitParsedList = nonNullRaw.map((v) => parseUnitToken(v));
    const unitMatches = unitParsedList.filter(Boolean) as {
      value: number;
      spec: UnitSpec;
      rawUnit: string;
    }[];
    const isUnitCol =
      nonNullRaw.length > 0 && unitMatches.length / nonNullRaw.length >= 0.65 &&
      new Set(unitMatches.map((m) => m.spec.family)).size === 1;

    if (isUnitCol && config.normalizeUnits) {
      const targetUnit = unitMatches[0].spec.targetUnit;
      const distinctRawUnits = new Set(unitMatches.map((m) => m.rawUnit.toLowerCase()));
      hints.unitColumns.push({ column: col, targetUnit });
      hints.numericColumns.push(col);
      columnTypes.set(col, 'numeric');
      const st = columnStatsMap.get(col)!;
      st.type = 'numeric';
      st.unitNormalizedTo = targetUnit;

      let converted = 0;
      for (const rowObj of workingRows) {
        const raw = rowObj.data[col];
        if (isNullish(raw)) {
          rowObj.data[col] = null;
          continue;
        }
        const beforeStr = String(raw);
        const parsed = parseUnitToken(beforeStr);
        if (parsed) {
          const rounded = roundSmart(parsed.value, 2);
          rowObj.data[col] = rounded;
          converted++;
          valuesStandardized++;
          rowObj.diffs[col] = {
            before: beforeStr,
            after: String(rounded),
            kind: 'unit',
            reason: `Normalized unit "${parsed.rawUnit}" to ${targetUnit}`,
          };
        } else {
          const fallbackNum = parseNumericToken(beforeStr).value;
          if (fallbackNum !== null) {
            rowObj.data[col] = roundSmart(fallbackNum, 2);
            converted++;
            valuesStandardized++;
          } else {
            rowObj.data[col] = null;
          }
        }
      }
      addAuditNote(
        col,
        distinctRawUnits.size > 1
          ? `Mixed measurement units (${Array.from(distinctRawUnits).join(', ')})`
          : `Numeric values embedded with unit strings (${targetUnit})`,
        `Normalized to unified numeric ${targetUnit} (${converted} cells)`,
        'ML estimators require consistent numeric scales without text unit suffixes.',
      );
      continue;
    }

    // 2. Check for dates
    const dateHits = nonNullRaw.map((v) => parseDateToIso(v)).filter(Boolean);
    const looksLikeDateCol =
      nonNullRaw.length > 0 && dateHits.length / nonNullRaw.length >= 0.65 &&
      (/(date|time|day|dob|created|updated|order_?dt|joined|listed)/i.test(col) ||
        nonNullRaw.some((v) => /[/-]/.test(v) || /[a-zA-Z]{3}/.test(v)));

    if (looksLikeDateCol && config.standardizeDates) {
      hints.dateColumns.push(col);
      columnTypes.set(col, 'date');
      columnStatsMap.get(col)!.type = 'date';
      let converted = 0;
      let nonIsoCount = 0;
      for (const rowObj of workingRows) {
        const raw = rowObj.data[col];
        if (isNullish(raw)) {
          rowObj.data[col] = null;
          continue;
        }
        const beforeStr = String(raw);
        const iso = parseDateToIso(beforeStr);
        if (iso) {
          if (cleanWhitespace(beforeStr) !== iso) {
            nonIsoCount++;
            converted++;
            valuesStandardized++;
            rowObj.diffs[col] = {
              before: beforeStr,
              after: iso,
              kind: 'date',
              reason: 'Standardized date to ISO 8601 (YYYY-MM-DD)',
            };
          }
          rowObj.data[col] = iso;
        } else {
          rowObj.data[col] = cleanWhitespace(beforeStr);
        }
      }
      if (nonIsoCount > 0) {
        addAuditNote(
          col,
          'Inconsistent date formats across rows',
          `Standardized ${converted} date(s) to ISO 8601 (YYYY-MM-DD)`,
          'Consistent ISO dates sort lexicographically and parse reliably across tools.',
        );
      } else {
        addAuditNote(
          col,
          'Date column verified',
          'Confirmed ISO 8601 (YYYY-MM-DD) format',
          'Ready for temporal feature extraction (year, month, lag).',
        );
      }
      continue;
    }

    // 3. Check for numeric / currency / percentage
    const numChecks = nonNullRaw.map((v) => parseNumericToken(v));
    const numericCount = numChecks.filter((r) => r.value !== null).length;
    const isNumericCol = nonNullRaw.length > 0 && numericCount / nonNullRaw.length >= 0.7;

    if (isNumericCol) {
      const hasCurrency = numChecks.some((r) => r.hadCurrency);
      const hasPercent = numChecks.some((r) => r.hadPercent);
      const hasCommas = nonNullRaw.some((v) => /,/.test(v));
      if (hasCurrency) hints.currencyColumns.push(col);
      if (hasPercent) hints.percentColumns.push(col);
      hints.numericColumns.push(col);
      columnTypes.set(col, 'numeric');
      columnStatsMap.get(col)!.type = 'numeric';

      let cleanedCount = 0;
      for (const rowObj of workingRows) {
        const raw = rowObj.data[col];
        if (isNullish(raw)) {
          rowObj.data[col] = null;
          continue;
        }
        const beforeStr = String(raw);
        const parsed = parseNumericToken(beforeStr);
        if (parsed.value !== null) {
          const rounded = roundSmart(parsed.value, 2);
          rowObj.data[col] = rounded;
          if (cleanWhitespace(beforeStr) !== String(rounded) && (parsed.hadCurrency || parsed.hadPercent || /[,$\s()]/.test(beforeStr))) {
            cleanedCount++;
            valuesStandardized++;
            rowObj.diffs[col] = {
              before: beforeStr,
              after: String(rounded),
              kind: 'cleaned',
              reason: parsed.hadCurrency
                ? 'Stripped currency symbols & separators to numeric'
                : parsed.hadPercent
                  ? 'Stripped % symbol to numeric value'
                  : 'Parsed formatted string to numeric',
            };
          }
        } else {
          // Non-parseable text inside mostly numeric column -> coerce to null for clean imputation
          rowObj.data[col] = null;
          cleanedCount++;
          rowObj.diffs[col] = {
            before: beforeStr,
            after: 'NaN -> pending',
            kind: 'cleaned',
            reason: 'Invalid non-numeric token coerced to null',
          };
        }
      }

      if (hasCurrency || hasPercent || hasCommas || cleanedCount > 0) {
        const issueParts: string[] = [];
        if (hasCurrency) issueParts.push('currency symbols ($, ₹, €, £)');
        if (hasPercent) issueParts.push('percentage signs (%)');
        if (hasCommas) issueParts.push('thousand separators');
        if (issueParts.length === 0) issueParts.push('formatted numeric strings');
        addAuditNote(
          col,
          `Numeric values stored with ${issueParts.join(' & ')}`,
          `Converted ${cleanedCount} value(s) to clean numeric type`,
          'Numeric ML algorithms require pure float/int values without formatting characters.',
        );
      }
      continue;
    }

    // 4. Categorical / Text column: whitespace strip + casing/typo standardization
    hints.categoricalColumns.push(col);
    columnTypes.set(col, 'categorical');
    columnStatsMap.get(col)!.type = 'categorical';

    // Track most common casing per lowercase key for consistent casing
    const casingCounts = new Map<string, Map<string, number>>();
    for (const raw of nonNullRaw) {
      const lower = raw.toLowerCase();
      if (!casingCounts.has(lower)) casingCounts.set(lower, new Map());
      casingCounts.get(lower)!.set(raw, (casingCounts.get(lower)!.get(raw) ?? 0) + 1);
    }

    const colReplacements: Record<string, string> = {};
    let wsTrimmed = 0;
    let caseFixed = 0;

    for (const rowObj of workingRows) {
      const raw = rowObj.data[col];
      if (isNullish(raw)) {
        rowObj.data[col] = null;
        continue;
      }
      const origStr = String(raw);
      const stripped = cleanWhitespace(origStr);
      let finalStr = stripped;

      if (config.standardizeCasing) {
        const lower = stripped.toLowerCase();
        if (TYPO_ALIAS_MAP[lower]) {
          finalStr = TYPO_ALIAS_MAP[lower];
        } else {
          const variants = casingCounts.get(lower);
          if (variants && variants.size > 1) {
            finalStr = toTitleCase(stripped);
          } else if (stripped === stripped.toLowerCase() || stripped === stripped.toUpperCase()) {
            // Avoid ruining short acronyms like "Q4" or "IT"
            if (stripped.length > 2 || !/^[A-Z]{2}$/.test(stripped)) {
              finalStr = toTitleCase(stripped);
            }
          }
        }
      }

      if (finalStr !== origStr) {
        valuesStandardized++;
        if (stripped !== origStr && finalStr === stripped) {
          wsTrimmed++;
          rowObj.diffs[col] = {
            before: origStr,
            after: finalStr,
            kind: 'cleaned',
            reason: 'Trimmed extra leading/trailing/internal whitespace',
          };
        } else {
          caseFixed++;
          colReplacements[stripped] = finalStr;
          rowObj.diffs[col] = {
            before: origStr,
            after: finalStr,
            kind: 'case',
            reason: `Standardized casing/abbreviation ("${stripped}" -> "${finalStr}")`,
          };
        }
      }

      rowObj.data[col] = finalStr;
    }

    if (Object.keys(colReplacements).length > 0) {
      hints.valueReplacements[col] = colReplacements;
    }
    if (wsTrimmed > 0 || caseFixed > 0) {
      const issues: string[] = [];
      if (caseFixed > 0) issues.push('inconsistent casing/abbreviations');
      if (wsTrimmed > 0) issues.push('leading/trailing whitespace');
      addAuditNote(
        col,
        `Text contains ${issues.join(' and ')}`,
        `Standardized ${wsTrimmed + caseFixed} text value(s)`,
        'Prevents duplicate one-hot categories for the same real-world label.',
      );
    }
  }

  // --- STAGE 4: Target Variable Protection (Leakage Prevention) ---
  let targetRowsDropped = 0;
  if (targetCol) {
    const beforeLen = workingRows.length;
    workingRows = workingRows.filter((rowObj) => !isNullish(rowObj.data[targetCol]));
    targetRowsDropped = beforeLen - workingRows.length;
    if (targetRowsDropped > 0) {
      addAuditNote(
        targetCol,
        `${targetRowsDropped} missing target label(s) detected`,
        `Dropped ${targetRowsDropped} row(s) — never imputed target`,
        'Imputing target values injects synthetic ground truth and causes severe data leakage.',
      );
    } else {
      addAuditNote(
        targetCol,
        'Protected ML target column',
        'Verified zero missing targets; excluded from imputation',
        'Prevents target leakage during preprocessing.',
      );
    }
  }

  // Deterministic train/test split for leak-free parameter fitting
  const trainMask = buildTrainMask(workingRows.length, config.trainSplitPct);
  const trainRows = workingRows.filter((_, idx) => trainMask[idx]);
  const testRowCount = workingRows.length - trainRows.length;

  // --- STAGE 5: Missing Value Imputation & 1.5*IQR Outlier Winsorization (Fit on Train Split Only) ---
  let cellsImputed = 0;
  let outliersCapped = 0;

  for (const col of keptColumns) {
    if (col === targetCol) continue;
    const type = columnTypes.get(col) ?? 'categorical';
    const st = columnStatsMap.get(col)!;

    if (type === 'numeric') {
      const trainNums = trainRows
        .map((r) => r.data[col])
        .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));

      if (trainNums.length === 0) continue;

      const sortedTrain = [...trainNums].sort((a, b) => a - b);
      const medianVal = percentile(sortedTrain, 0.5);
      const meanVal = computeMean(trainNums);
      const skew = computeSkewness(trainNums);
      st.skewness = roundSmart(skew, 2);

      const useMedian =
        config.numericImpute === 'median' ||
        (config.numericImpute === 'auto' && Math.abs(skew) >= 0.75);

      const fillVal = roundSmart(useMedian ? medianVal : meanVal, 2);
      const methodLabel = useMedian ? 'median' : 'mean';
      st.imputeMethod = methodLabel;
      st.imputeValue = String(fillVal);

      if (useMedian) hints.medianImputeColumns.push(col);
      else hints.meanImputeColumns.push(col);

      // Fit 1.5*IQR bounds on training split only
      const q1 = percentile(sortedTrain, 0.25);
      const q3 = percentile(sortedTrain, 0.75);
      const iqr = q3 - q1;
      const lowerFence = roundSmart(q1 - 1.5 * iqr, 2);
      const upperFence = roundSmart(q3 + 1.5 * iqr, 2);
      st.iqrLower = lowerFence;
      st.iqrUpper = upperFence;

      let colImputed = 0;
      let colCapped = 0;

      for (const rowObj of workingRows) {
        const cur = rowObj.data[col];
        if (cur === null || cur === undefined || typeof cur !== 'number' || !Number.isFinite(cur)) {
          const prevDiff = rowObj.diffs[col];
          rowObj.data[col] = fillVal;
          cellsImputed++;
          colImputed++;
          rowObj.diffs[col] = {
            before: prevDiff ? prevDiff.before : 'null',
            after: String(fillVal),
            kind: 'imputed',
            reason: `Imputed with train-split ${methodLabel} (${fillVal}${Math.abs(skew) >= 0.75 ? `, skew=${st.skewness}` : ''})`,
          };
        } else if (config.capOutliersIqr && iqr > 0) {
          if (cur < lowerFence) {
            rowObj.data[col] = lowerFence;
            outliersCapped++;
            colCapped++;
            rowObj.diffs[col] = {
              before: rowObj.diffs[col]?.before ?? String(cur),
              after: String(lowerFence),
              kind: 'capped',
              reason: `Capped low outlier via 1.5×IQR fence (${lowerFence})`,
            };
          } else if (cur > upperFence) {
            rowObj.data[col] = upperFence;
            outliersCapped++;
            colCapped++;
            rowObj.diffs[col] = {
              before: rowObj.diffs[col]?.before ?? String(cur),
              after: String(upperFence),
              kind: 'capped',
              reason: `Capped high outlier via 1.5×IQR fence (${upperFence})`,
            };
          }
        }
      }

      st.outliersCapped = colCapped;
      if (colImputed > 0) {
        addAuditNote(
          col,
          `${colImputed} missing numeric cell(s) (skew=${st.skewness})`,
          `Imputed using train-split ${methodLabel} (${fillVal})`,
          useMedian
            ? 'Skewed distribution makes median robust against extreme values.'
            : 'Approximately symmetric distribution preserves mean without distortion.',
        );
      }
      if (colCapped > 0) {
        addAuditNote(
          col,
          `${colCapped} extreme outlier(s) outside [${lowerFence}, ${upperFence}]`,
          `Winsorized at train-split 1.5×IQR bounds`,
          'Preserves row count while preventing outliers from skewing gradients and scaling.',
        );
      }
    } else if (type === 'categorical' || type === 'date') {
      const freq = new Map<string, number>();
      for (const r of trainRows) {
        const v = r.data[col];
        if (!isNullish(v)) {
          const s = String(v);
          freq.set(s, (freq.get(s) ?? 0) + 1);
        }
      }
      let modeVal = 'Unknown';
      let bestCount = 0;
      for (const [k, cnt] of freq.entries()) {
        if (cnt > bestCount) {
          bestCount = cnt;
          modeVal = k;
        }
      }

      const fillVal = type === 'date' ? 'Unknown' : config.categoricalImpute === 'mode' ? modeVal : 'Unknown';
      st.imputeMethod = fillVal === 'Unknown' ? '"Unknown"' : 'mode';
      st.imputeValue = fillVal;

      let colImputed = 0;
      for (const rowObj of workingRows) {
        if (isNullish(rowObj.data[col])) {
          rowObj.data[col] = fillVal;
          cellsImputed++;
          colImputed++;
          rowObj.diffs[col] = {
            before: 'null',
            after: fillVal,
            kind: 'imputed',
            reason:
              fillVal === 'Unknown'
                ? 'Imputed missing category as "Unknown"'
                : `Imputed with train-split mode ("${fillVal}")`,
          };
        }
      }

      if (colImputed > 0) {
        addAuditNote(
          col,
          `${colImputed} missing categorical/date value(s)`,
          `Filled with ${fillVal === 'Unknown' ? '"Unknown"' : `train-split mode ("${fillVal}")`}`,
          'Preserves row completeness without fabricating unverified numeric signals.',
        );
      }
    }

    // Final null/unique counts
    const afterVals = workingRows.map((r) => r.data[col]);
    st.nullCountAfter = afterVals.filter((v) => isNullish(v)).length;
    st.uniqueAfter = new Set(afterVals.filter((v) => !isNullish(v)).map((v) => String(v))).size;
  }

  // Finalize audit entries for kept columns
  for (const col of keptColumns) {
    const inferredBase = columnTypes.get(col) ?? 'categorical';
    const inferredType = col === targetCol ? 'target' : inferredBase;
    const affectedCells = workingRows.reduce((acc, r) => acc + (r.diffs[col] ? 1 : 0), 0);
    const issues = issueReasons.get(col);
    const actions = actionReasons.get(col);
    const whys = whyReasons.get(col);

    auditMap.set(col, {
      columnName: col,
      sourceIssue: issues && issues.length > 0 ? issues.join('; ') : 'Clean values, no format anomalies',
      cleaningAction: actions && actions.length > 0 ? actions.join('; ') : 'Retained unchanged',
      why: whys && whys.length > 0 ? whys.join(' ') : 'Valid ML feature conforming to target schema.',
      stage: col === targetCol ? 4 : affectedCells > 0 ? 3 : 2,
      dropped: false,
      inferredType,
      affectedCells,
    });
  }

  const auditEntries: ColumnAuditEntry[] = originalColumns.map((col) => auditMap.get(col)!);

  const exportFileName = getExportFileName(dataset.fileName, dataset.format);
  const exportEngine = FORMAT_META[dataset.format].browserWriter;

  // Build real before/after examples for each stage directly from transformations
  const pickDiffExamples = (
    predicate: (diff: CellDiff) => boolean,
    limit = 4,
  ): { column: string; before: string; after: string; note: string }[] => {
    const out: { column: string; before: string; after: string; note: string }[] = [];
    const seen = new Set<string>();
    for (const rowObj of workingRows) {
      for (const [col, diff] of Object.entries(rowObj.diffs)) {
        if (!predicate(diff)) continue;
        const key = `${col}:${diff.before}->${diff.after}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ column: col, before: diff.before, after: diff.after, note: diff.reason });
        if (out.length >= limit) return out;
      }
    }
    return out;
  };

  const stage1Examples = originalColumns.slice(0, 4).map((col) => {
    const sampleVal = originalRows.find((r) => !isNullish(r[col]))?.[col];
    return {
      column: col,
      before: `.${dataset.format.toUpperCase()}`,
      after: sampleVal !== undefined && sampleVal !== null ? String(sampleVal).trim().slice(0, 22) : 'null',
      note: 'Extracted raw column value',
    };
  });

  const stage2Examples = [
    ...(duplicatesRemoved > 0
      ? [
          {
            column: 'Rows',
            before: `${originalRows.length} rows`,
            after: `${originalRows.length - duplicatesRemoved} unique`,
            note: `Removed ${duplicatesRemoved} exact duplicate(s)`,
          },
        ]
      : []),
    ...droppedColumns.slice(0, 2).map((d) => ({
      column: d.name,
      before: 'Kept',
      after: 'Dropped',
      note: d.reason,
    })),
    ...pickDiffExamples((d) => d.kind === 'case', 2),
  ].slice(0, 4);

  const stage3Examples = pickDiffExamples(
    (d) => d.kind === 'unit' || d.kind === 'date' || d.kind === 'cleaned',
    4,
  );

  const stage4Examples = [
    ...(targetCol
      ? [
          {
            column: targetCol,
            before: `${targetRowsDropped} null target`,
            after: targetRowsDropped > 0 ? `${targetRowsDropped} dropped` : '0 missing',
            note: 'Never imputed target column',
          },
        ]
      : []),
    {
      column: 'Split',
      before: `${workingRows.length} rows`,
      after: `${trainRows.length} train / ${testRowCount} test`,
      note: 'Imputers & IQR fit on train only',
    },
  ];

  const stage5Examples = [
    ...pickDiffExamples((d) => d.kind === 'capped', 2),
    ...pickDiffExamples((d) => d.kind === 'imputed', 3),
  ].slice(0, 4);

  const stage6Examples = [
    {
      column: 'Output',
      before: dataset.fileName,
      after: exportFileName,
      note: `Preserves original .${dataset.format} format`,
    },
    {
      column: 'Schema',
      before: `${originalRows.length}×${originalColumns.length}`,
      after: `${workingRows.length}×${keptColumns.length}`,
      note: `Engine: ${exportEngine}`,
    },
  ];

  const stages: StageSummary[] = [
    {
      stageNumber: 1,
      title: 'Ingestion & Table Extraction',
      summary: dataset.extractionMethod,
      actions: dataset.extractionNotes,
      metricLabel: 'Extracted',
      metricValue: `${originalRows.length} × ${originalColumns.length}`,
      examples: stage1Examples,
    },
    {
      stageNumber: 2,
      title: 'Structural & Schema Cleanup',
      summary: 'Deduplicated exact rows, pruned low-signal columns, and trimmed whitespace.',
      actions: [
        `Removed ${duplicatesRemoved} exact duplicate row(s).`,
        `Dropped ${droppedColumns.length} column(s) (${hints.constantColumns.length} constant, ${hints.highMissingColumns.length} high-missing, ${hints.idColumns.length} ID).`,
        `Standardized text casing & whitespace across ${hints.categoricalColumns.length} categorical column(s).`,
      ],
      metricLabel: 'Cols Kept',
      metricValue: `${keptColumns.length}/${originalColumns.length}`,
      examples: stage2Examples,
    },
    {
      stageNumber: 3,
      title: 'Type & Format Standardization',
      summary: 'Parsed formatted numbers, dates, and mixed units into consistent ML types.',
      actions: [
        `Cleaned ${hints.currencyColumns.length + hints.percentColumns.length} currency/percent column(s).`,
        `Standardized ${hints.dateColumns.length} date column(s) to ISO 8601.`,
        `Unified ${hints.unitColumns.length} mixed-unit measurement column(s).`,
      ],
      metricLabel: 'Normalized',
      metricValue: `${valuesStandardized} cells`,
      examples: stage3Examples,
    },
    {
      stageNumber: 4,
      title: 'Target Protection & Leakage Guard',
      summary: targetCol
        ? `Locked "${targetCol}" as target; fitted all stats on ${config.trainSplitPct}% train split only.`
        : 'No target column selected; statistics fitted on train split partition.',
      actions: [
        targetCol
          ? `Dropped ${targetRowsDropped} row(s) with missing target "${targetCol}".`
          : 'No rows dropped for missing target.',
        `Split: ${trainRows.length} train / ${testRowCount} test rows for leak-free estimation.`,
      ],
      metricLabel: 'Target Drops',
      metricValue: `${targetRowsDropped} rows`,
      examples: stage4Examples,
    },
    {
      stageNumber: 5,
      title: 'Missing Value & Outlier Treatment',
      summary: 'Imputed nulls by distribution skewness and capped extremes via 1.5×IQR.',
      actions: [
        `Imputed ${cellsImputed} missing cell(s) (${hints.medianImputeColumns.length} median, ${hints.meanImputeColumns.length} mean).`,
        config.capOutliersIqr
          ? `Winsorized ${outliersCapped} extreme outlier(s) without dropping rows.`
          : 'IQR outlier capping disabled by user.',
      ],
      metricLabel: 'Fixed',
      metricValue: `${cellsImputed + outliersCapped} cells`,
      examples: stage5Examples,
    },
    {
      stageNumber: 6,
      title: 'Same-Format Round-Trip Export',
      summary: `Reconstructs output directly into original .${dataset.format} format.`,
      actions: [
        `Output filename: ${exportFileName}`,
        `Browser writer: ${exportEngine} · Python writer: ${FORMAT_META[dataset.format].pythonWriter}`,
      ],
      metricLabel: 'Format',
      metricValue: `.${dataset.format.toUpperCase()}`,
      examples: stage6Examples,
    },
  ];

  const cleanedRows = workingRows.map((r) => r.data);
  const cellDiffs: Record<number, Record<string, CellDiff>> = {};
  workingRows.forEach((r, idx) => {
    if (Object.keys(r.diffs).length > 0) cellDiffs[idx] = r.diffs;
  });

  return {
    originalColumns,
    cleanedColumns: keptColumns,
    droppedColumns,
    originalRows,
    cleanedRows,
    cellDiffs,
    auditEntries,
    columnStats: originalColumns.map((c) => columnStatsMap.get(c)!),
    stages,
    splitStats: {
      totalCleanableRows: workingRows.length,
      trainRows: trainRows.length,
      testRows: testRowCount,
      trainRatioPct: config.trainSplitPct,
      fittedOn: `${trainRows.length} training rows (${config.trainSplitPct}%)`,
    },
    duplicatesRemoved,
    targetRowsDropped,
    cellsImputed,
    outliersCapped,
    valuesStandardized,
    hints,
    exportFileName,
    exportEngine,
  };
}
