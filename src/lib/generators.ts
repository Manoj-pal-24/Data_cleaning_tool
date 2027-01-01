import type { CleaningConfig, CleaningResult, RawDataset } from '../types/pipeline';

function escapeMd(val: string): string {
  return val.replace(/\|/g, '\\|').replace(/\n/g, ' ').trim();
}

export function generateAuditMarkdown(result: CleaningResult): string {
  const header = [
    '| Column Name | Source Format Issue | Cleaning Action Applied | Why |',
    '| :--- | :--- | :--- | :--- |',
  ];
  const lines = result.auditEntries.map(
    (entry) =>
      `| \`${escapeMd(entry.columnName)}\` | ${escapeMd(entry.sourceIssue)} | ${escapeMd(entry.cleaningAction)} | ${escapeMd(entry.why)} |`,
  );
  return [...header, ...lines].join('\n');
}

function pyStr(s: string): string {
  return JSON.stringify(s);
}

function pyList(items: string[]): string {
  if (items.length === 0) return '[]';
  return `[${items.map((i) => pyStr(i)).join(', ')}]`;
}

export function generatePythonPipeline(
  dataset: RawDataset,
  config: CleaningConfig,
  result: CleaningResult,
): string {
  const { hints } = result;
  const targetArg = config.targetColumn ? pyStr(config.targetColumn) : 'None';
  const testSize = Number(((100 - config.trainSplitPct) / 100).toFixed(2));
  const missingThreshold = Number((config.missingThresholdPct / 100).toFixed(2));

  const aliasDictEntries = Object.entries(hints.valueReplacements)
    .filter(([, map]) => Object.keys(map).length > 0)
    .map(([col, map]) => {
      const pairs = Object.entries(map)
        .map(([k, v]) => `        ${pyStr(k.toLowerCase())}: ${pyStr(v)},`)
        .join('\n');
      return `    ${pyStr(col)}: {\n${pairs}\n    },`;
    })
    .join('\n');

  const unitDictEntries = hints.unitColumns
    .map((u) => `    ${pyStr(u.column)}: ${pyStr(u.targetUnit)},`)
    .join('\n');

  return `# pip install pandas openpyxl pdfplumber python-docx reportlab scikit-learn
"""
Automated Multi-Format Data Engineering & ML Preprocessing Pipeline
Source file: ${dataset.fileName} (${dataset.format.toUpperCase()})
Export target: ${result.exportFileName}
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Optional

import pandas as pd
import pdfplumber
from docx import Document
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
from sklearn.impute import SimpleImputer
from sklearn.model_selection import train_test_split


# Discovered schema hints for ${dataset.fileName}
KNOWN_ID_COLUMNS = ${pyList(hints.idColumns)}
KNOWN_CURRENCY_OR_PCT_COLUMNS = ${pyList(Array.from(new Set([...hints.currencyColumns, ...hints.percentColumns])))}
KNOWN_DATE_COLUMNS = ${pyList(hints.dateColumns)}
UNIT_TARGETS = {
${unitDictEntries || '    # e.g. "Property_Area": "sqft"'}
}
VALUE_ALIASES = {
${aliasDictEntries || '    # e.g. "City": {"ny": "New York"}'}
}
ID_NAME_PATTERN = re.compile(
    r"^(row_?id|id|uuid|guid|index|idx|record_?id|txn_?id|transaction_?id|"
    r"invoice_?id|order_?id|emp_?id|employee_?id|patient_?id|unnamed:?\\s*\\d*)$",
    re.IGNORECASE,
)


def _normalize_matrix(rows: list[list[Optional[str]]]) -> pd.DataFrame:
    cleaned_rows = [
        [re.sub(r"\\s+", " ", (cell or "")).strip() for cell in r]
        for r in rows
        if any((cell or "").strip() for cell in r)
    ]
    if not cleaned_rows:
        return pd.DataFrame()

    header = cleaned_rows[0]
    seen: dict[str, int] = {}
    columns: list[str] = []
    for idx, col in enumerate(header):
        name = col or f"Column_{idx + 1}"
        count = seen.get(name, 0)
        seen[name] = count + 1
        columns.append(f"{name}_{count + 1}" if count > 0 else name)

    data = []
    for r in cleaned_rows[1:]:
        # Skip repeated table headers on multi-page documents
        if sum(1 for a, b in zip(r, header) if a and a == b) >= max(2, int(len(header) * 0.7)):
            continue
        padded = r + [""] * (len(columns) - len(r))
        data.append([val if val != "" else None for val in padded[: len(columns)]])

    return pd.DataFrame(data, columns=columns)


def load_any_format(file_path: str) -> pd.DataFrame:
    """Stage 1: Detect format and extract tabular data into a pandas DataFrame."""
    path = Path(file_path)
    ext = path.suffix.lower()

    if ext == ".csv":
        return pd.read_csv(path)

    if ext in {".xlsx", ".xls"}:
        return pd.read_excel(path, engine="openpyxl")

    if ext == ".json":
        raw = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(raw, list):
            return pd.json_normalize(raw)
        if isinstance(raw, dict):
            for val in raw.values():
                if isinstance(val, list):
                    return pd.json_normalize(val)
            return pd.json_normalize([raw])
        raise ValueError("Unsupported JSON structure.")

    if ext == ".docx":
        doc = Document(str(path))
        if doc.tables:
            # Select the largest table by cell count
            best_table = max(doc.tables, key=lambda t: len(t.rows) * max(1, len(t.columns)))
            matrix = [[cell.text for cell in row.cells] for row in best_table.rows]
            return _normalize_matrix(matrix)

        # Fallback for delimiter-separated text paragraphs
        lines = [p.text.strip() for p in doc.paragraphs if p.text.strip()]
        delimited = [ln for ln in lines if ("|" in ln or "\\t" in ln or "," in ln)]
        if len(delimited) >= 2:
            sep = "|" if "|" in delimited[0] else ("\\t" if "\\t" in delimited[0] else ",")
            return _normalize_matrix([[c.strip() for c in ln.split(sep)] for ln in delimited])
        raise ValueError("No tables or delimited rows found in DOCX.")

    if ext == ".pdf":
        all_rows: list[list[Optional[str]]] = []
        with pdfplumber.open(str(path)) as pdf:
            for page in pdf.pages:
                tables = page.extract_tables() or []
                for tbl in tables:
                    all_rows.extend(tbl)

            if not all_rows:
                # Borderless fallback: split text lines on 2+ spaces or pipes
                for page in pdf.pages:
                    text = page.extract_text() or ""
                    for line in text.splitlines():
                        parts = [p.strip() for p in re.split(r"\\s{2,}|\\|", line.strip()) if p.strip()]
                        if len(parts) >= 2:
                            all_rows.append(parts)
        return _normalize_matrix(all_rows)

    raise ValueError(f"Unsupported file extension: {ext}")


def _clean_numeric_series(series: pd.Series) -> pd.Series:
    cleaned = (
        series.astype(str)
        .str.strip()
        .str.replace(r"^\\((.+)\\)$", r"-\\1", regex=True)
        .str.replace(r"[$₹€£¥,%]", "", regex=True)
        .str.replace(r"\\b(usd|inr|eur|gbp)\\b", "", regex=True, flags=re.IGNORECASE)
        .str.replace(r"\\s+", "", regex=True)
    )
    return pd.to_numeric(cleaned, errors="coerce")


def _normalize_unit_series(series: pd.Series, target_unit: str) -> pd.Series:
    def _convert(value: object) -> Optional[float]:
        if pd.isna(value):
            return None
        match = re.match(r"^([-+]?\\d[\\d,]*(?:\\.\\d+)?)\\s*([a-zA-Z°²]+)$", str(value).strip())
        if not match:
            return pd.to_numeric(str(value).replace(",", ""), errors="coerce")
        num = float(match.group(1).replace(",", ""))
        unit = match.group(2).lower().replace(" ", "")
        if target_unit == "sqft" and unit in {"sqm", "m2", "m²"}:
            return round(num * 10.7639, 2)
        if target_unit == "kg" and unit in {"lb", "lbs", "pound", "pounds"}:
            return round(num * 0.453592, 2)
        if target_unit == "kg" and unit in {"g", "gm", "gms"}:
            return round(num / 1000.0, 2)
        if target_unit == "km" and unit in {"mi", "mile", "miles"}:
            return round(num * 1.60934, 2)
        if target_unit == "cm" and unit in {"in", "inch", "inches"}:
            return round(num * 2.54, 2)
        if target_unit == "°C" and unit in {"°f", "f", "degf", "fahrenheit"}:
            return round((num - 32.0) * 5.0 / 9.0, 2)
        return round(num, 2)

    return series.map(_convert).astype(float)


def clean_dataset(
    df: pd.DataFrame,
    target_col: Optional[str] = ${targetArg},
    drop_ids: bool = ${config.dropIdColumns ? 'True' : 'False'},
    missing_threshold: float = ${missingThreshold},
    test_size: float = ${testSize},
) -> pd.DataFrame:
    """Stages 2-5: Structural cleanup, type standardization, leakage-free imputation & IQR capping."""
    out = df.copy()

    # Standardize null tokens before structural checks
    null_tokens = {"", "null", "none", "n/a", "na", "nan", "nil", "-", "--", "?", "missing", "#n/a"}
    out = out.apply(
        lambda col: col.map(
            lambda v: None if (pd.isna(v) or str(v).strip().lower() in null_tokens) else v
        )
    )

    # Stage 2: Exact deduplication & column pruning
    out = out.drop_duplicates().reset_index(drop=True)

    cols_to_drop: list[str] = []
    for col in out.columns:
        if col == target_col:
            continue
        if out[col].isna().mean() > missing_threshold:
            cols_to_drop.append(col)
        elif out[col].dropna().astype(str).str.strip().nunique() <= 1:
            cols_to_drop.append(col)
        elif drop_ids and (col in KNOWN_ID_COLUMNS or ID_NAME_PATTERN.match(str(col).strip())):
            cols_to_drop.append(col)
    if cols_to_drop:
        out = out.drop(columns=cols_to_drop)

    # Stage 3: Data type & format standardization
    for col in out.columns:
        if col in UNIT_TARGETS:
            out[col] = _normalize_unit_series(out[col], UNIT_TARGETS[col])
        elif col in KNOWN_DATE_COLUMNS:
            parsed_dates = pd.to_datetime(out[col], errors="coerce", format="mixed")
            out[col] = parsed_dates.dt.strftime("%Y-%m-%d")
        elif col in KNOWN_CURRENCY_OR_PCT_COLUMNS:
            out[col] = _clean_numeric_series(out[col])
        elif out[col].dtype == object:
            # Attempt numeric coercion if mostly numeric strings
            numeric_try = _clean_numeric_series(out[col])
            non_null = out[col].notna().sum()
            if non_null > 0 and (numeric_try.notna().sum() / non_null) >= 0.70:
                out[col] = numeric_try
            else:
                out[col] = out[col].map(
                    lambda v: re.sub(r"\\s+", " ", str(v)).strip() if pd.notna(v) else None
                )
                alias_map = VALUE_ALIASES.get(col, {})
                if alias_map:
                    out[col] = out[col].map(
                        lambda v: alias_map.get(v.lower(), v.title()) if isinstance(v, str) else v
                    )

    # Stage 4: Target Variable Protection (never impute missing target values)
    if target_col and target_col in out.columns:
        out = out.dropna(subset=[target_col]).reset_index(drop=True)

    # Split to prevent data leakage when fitting imputers and IQR caps
    if len(out) >= 4:
        train_idx, _ = train_test_split(out.index, test_size=test_size, random_state=42)
    else:
        train_idx = out.index

    # Stage 5: Missing value imputation & 1.5*IQR Winsorization (fit on training split only)
    for col in out.columns:
        if col == target_col:
            continue

        if pd.api.types.is_numeric_dtype(out[col]):
            train_series = out.loc[train_idx, col].dropna()
            if train_series.empty:
                continue

            skewness = float(train_series.skew()) if len(train_series) >= 3 else 0.0
            strategy = (
                "${config.numericImpute === 'median' ? 'median' : config.numericImpute === 'mean' ? 'mean' : 'auto'}"
            )
            if strategy == "auto":
                strategy = "median" if abs(skewness) >= 0.75 else "mean"

            imputer = SimpleImputer(strategy=strategy)
            imputer.fit(out.loc[train_idx, [col]])
            out[col] = imputer.transform(out[[col]]).ravel()

            if ${config.capOutliersIqr ? 'True' : 'False'}:
                q1 = train_series.quantile(0.25)
                q3 = train_series.quantile(0.75)
                iqr = q3 - q1
                if iqr > 0:
                    lower = q1 - 1.5 * iqr
                    upper = q3 + 1.5 * iqr
                    out[col] = out[col].clip(lower=lower, upper=upper)

            out[col] = out[col].round(2)
        else:
            if ${config.categoricalImpute === 'mode' ? 'True' : 'False'}:
                mode_vals = out.loc[train_idx, col].mode()
                fill_value = mode_vals.iloc[0] if not mode_vals.empty else "Unknown"
                out[col] = out[col].fillna(fill_value)
            else:
                out[col] = out[col].fillna("Unknown")

    return out


def export_same_format(df: pd.DataFrame, original_file_path: str) -> str:
    """Stage 6: Save cleaned DataFrame back to the exact original input extension."""
    src = Path(original_file_path)
    ext = src.suffix.lower()
    output_path = Path(f"cleaned_{src.stem}{ext}")

    if ext == ".csv":
        df.to_csv(output_path, index=False)
        return str(output_path)

    if ext in {".xlsx", ".xls"}:
        xlsx_out = output_path.with_suffix(".xlsx")
        df.to_excel(xlsx_out, index=False, engine="openpyxl")
        return str(xlsx_out)

    if ext == ".json":
        df.to_json(output_path, orient="records", indent=2)
        return str(output_path)

    if ext == ".docx":
        doc = Document()
        doc.add_heading(f"Cleaned Dataset: {src.name}", level=1)
        doc.add_paragraph(f"{len(df)} rows | {len(df.columns)} columns")
        table = doc.add_table(rows=1, cols=len(df.columns))
        table.style = "Light Grid Accent 1"
        for idx, col in enumerate(df.columns):
            table.rows[0].cells[idx].text = str(col)
        for row_vals in df.itertuples(index=False, name=None):
            row_cells = table.add_row().cells
            for idx, val in enumerate(row_vals):
                row_cells[idx].text = "" if pd.isna(val) else str(val)
        doc.save(str(output_path))
        return str(output_path)

    if ext == ".pdf":
        page_size = landscape(A4) if len(df.columns) > 5 else A4
        pdf_doc = SimpleDocTemplate(
            str(output_path),
            pagesize=page_size,
            leftMargin=28,
            rightMargin=28,
            topMargin=28,
            bottomMargin=28,
        )
        styles = getSampleStyleSheet()
        elements = [
            Paragraph(f"Cleaned Dataset: {src.name}", styles["Heading2"]),
            Paragraph(f"{len(df)} rows | {len(df.columns)} columns", styles["Normal"]),
            Spacer(1, 12),
        ]
        table_data = [list(df.columns)] + [
            ["" if pd.isna(v) else str(v) for v in row]
            for row in df.itertuples(index=False, name=None)
        ]
        tbl = Table(table_data, repeatRows=1)
        tbl.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#0F4C81")),
                    ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                    ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                    ("FONTSIZE", (0, 0), (-1, -1), 7.5),
                    ("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#CBD5E1")),
                    ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F8FAFC")]),
                    ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ]
            )
        )
        elements.append(tbl)
        pdf_doc.build(elements)
        return str(output_path)

    raise ValueError(f"Unsupported output extension: {ext}")


if __name__ == "__main__":
    INPUT_FILE = ${pyStr(dataset.fileName)}
    TARGET_COLUMN = ${targetArg}

    raw_df = load_any_format(INPUT_FILE)
    cleaned_df = clean_dataset(raw_df, target_col=TARGET_COLUMN)
    saved_path = export_same_format(cleaned_df, INPUT_FILE)
    print(f"Cleaned {len(raw_df)} -> {len(cleaned_df)} rows. Saved to: {saved_path}")
`;
}
