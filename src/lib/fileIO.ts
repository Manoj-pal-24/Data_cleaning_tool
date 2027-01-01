import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import mammoth from 'mammoth';
import {
  AlignmentType,
  BorderStyle,
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { CellValue, DataRow, FileFormat, RawDataset } from '../types/pipeline';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export const FORMAT_META: Record<
  FileFormat,
  {
    label: string;
    extension: string;
    mimeType: string;
    pythonReader: string;
    pythonWriter: string;
    browserWriter: string;
  }
> = {
  csv: {
    label: 'CSV',
    extension: '.csv',
    mimeType: 'text/csv;charset=utf-8;',
    pythonReader: 'pandas.read_csv',
    pythonWriter: 'df.to_csv(..., index=False)',
    browserWriter: 'PapaParse',
  },
  xlsx: {
    label: 'Excel',
    extension: '.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    pythonReader: 'pandas.read_excel (openpyxl)',
    pythonWriter: 'df.to_excel(..., index=False)',
    browserWriter: 'SheetJS (xlsx)',
  },
  json: {
    label: 'JSON',
    extension: '.json',
    mimeType: 'application/json;charset=utf-8;',
    pythonReader: 'pandas.read_json',
    pythonWriter: 'df.to_json(..., orient="records", indent=2)',
    browserWriter: 'JSON Serializer',
  },
  pdf: {
    label: 'PDF',
    extension: '.pdf',
    mimeType: 'application/pdf',
    pythonReader: 'pdfplumber (table + text fallback)',
    pythonWriter: 'reportlab SimpleDocTemplate Table',
    browserWriter: 'jsPDF + AutoTable',
  },
  docx: {
    label: 'Word',
    extension: '.docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    pythonReader: 'python-docx (doc.tables)',
    pythonWriter: 'python-docx Table Builder',
    browserWriter: 'docx.js Table Builder',
  },
};

export function detectFormat(fileName: string): FileFormat {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) return 'xlsx';
  if (lower.endsWith('.json')) return 'json';
  if (lower.endsWith('.pdf')) return 'pdf';
  if (lower.endsWith('.docx') || lower.endsWith('.doc')) return 'docx';
  return 'csv';
}

function flattenObject(obj: Record<string, unknown>, prefix = ''): DataRow {
  const out: DataRow = {};
  for (const [key, val] of Object.entries(obj)) {
    const fullKey = prefix ? `${prefix}_${key}` : key;
    if (val !== null && typeof val === 'object' && !Array.isArray(val)) {
      Object.assign(out, flattenObject(val as Record<string, unknown>, fullKey));
    } else if (Array.isArray(val)) {
      out[fullKey] = val.map((item) => (typeof item === 'object' ? JSON.stringify(item) : String(item))).join(', ');
    } else {
      out[fullKey] = val as CellValue;
    }
  }
  return out;
}

function normalizeRowsAndColumns(rawRows: DataRow[]): { columns: string[]; rows: DataRow[] } {
  const colSet: string[] = [];
  for (const row of rawRows) {
    for (const key of Object.keys(row)) {
      if (!colSet.includes(key)) colSet.push(key);
    }
  }
  const rows = rawRows
    .filter((r) => colSet.some((c) => r[c] !== null && r[c] !== undefined && String(r[c]).trim() !== ''))
    .map((r) => {
      const normalized: DataRow = {};
      for (const c of colSet) {
        normalized[c] = r[c] !== undefined ? r[c] : null;
      }
      return normalized;
    });
  return { columns: colSet, rows };
}

function matrixToDataset(matrix: string[][]): { columns: string[]; rows: DataRow[] } {
  const cleanMatrix = matrix
    .map((row) => row.map((cell) => (cell ?? '').replace(/\s+/g, ' ').trim()))
    .filter((row) => row.some((cell) => cell !== ''));

  if (cleanMatrix.length === 0) {
    return { columns: [], rows: [] };
  }

  // Pick header row as first row with at least half of max column count
  const maxCols = Math.max(...cleanMatrix.map((r) => r.length));
  let headerIdx = cleanMatrix.findIndex((r) => r.filter((c) => c !== '').length >= Math.max(2, Math.floor(maxCols * 0.6)));
  if (headerIdx < 0) headerIdx = 0;

  const rawHeaders = cleanMatrix[headerIdx];
  const seen = new Map<string, number>();
  const columns: string[] = [];
  for (let i = 0; i < maxCols; i++) {
    let name = rawHeaders[i] || `Column_${i + 1}`;
    const count = seen.get(name) ?? 0;
    seen.set(name, count + 1);
    if (count > 0) name = `${name}_${count + 1}`;
    columns.push(name);
  }

  const rows: DataRow[] = [];
  for (let r = headerIdx + 1; r < cleanMatrix.length; r++) {
    const arr = cleanMatrix[r];
    // Skip repeated header lines common in multi-page PDFs
    const matchesHeader = arr.filter((cell, idx) => cell !== '' && cell === rawHeaders[idx]).length;
    if (matchesHeader >= Math.max(2, Math.floor(columns.length * 0.7))) {
      continue;
    }
    const obj: DataRow = {};
    for (let c = 0; c < columns.length; c++) {
      const val = arr[c] ?? '';
      obj[columns[c]] = val === '' ? null : val;
    }
    rows.push(obj);
  }

  return normalizeRowsAndColumns(rows);
}

async function parseCsvFile(file: File): Promise<RawDataset> {
  const text = await file.text();
  const parsed = Papa.parse<DataRow>(text, {
    header: true,
    skipEmptyLines: 'greedy',
    dynamicTyping: false,
  });
  const { columns, rows } = normalizeRowsAndColumns(parsed.data);
  if (columns.length === 0) {
    throw new Error('No tabular columns detected in this CSV file.');
  }
  return {
    fileName: file.name,
    format: 'csv',
    columns,
    rows,
    extractionMethod: 'PapaParse delimited header parser (Python equivalent: pandas.read_csv)',
    extractionNotes: [
      `Detected delimiter "${parsed.meta.delimiter || ','}" across ${rows.length} rows and ${columns.length} columns.`,
      ...(parsed.errors.length > 0 ? [`Recovered from ${parsed.errors.length} formatting irregularity(ies).`] : []),
    ],
    sourceLabel: 'Uploaded CSV',
  };
}

async function parseExcelFile(file: File): Promise<RawDataset> {
  const buf = await file.arrayBuffer();
  const workbook = XLSX.read(buf, { type: 'array', raw: false, cellDates: true });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) {
    throw new Error('This Excel workbook contains no readable worksheets.');
  }
  const sheet = workbook.Sheets[sheetName];
  const jsonRows = XLSX.utils.sheet_to_json<DataRow>(sheet, { defval: null, raw: false });
  const { columns, rows } = normalizeRowsAndColumns(jsonRows);
  if (columns.length === 0) {
    throw new Error(`Worksheet "${sheetName}" appears to be empty.`);
  }
  return {
    fileName: file.name,
    format: 'xlsx',
    columns,
    rows,
    sheetName,
    extractionMethod: 'SheetJS workbook extractor (Python equivalent: pandas.read_excel with openpyxl)',
    extractionNotes: [
      `Extracted worksheet "${sheetName}" (${workbook.SheetNames.length} sheet(s) in workbook).`,
      `Recovered ${rows.length} tabular records and ${columns.length} columns.`,
    ],
    sourceLabel: 'Uploaded Excel',
  };
}

async function parseJsonFile(file: File): Promise<RawDataset> {
  const text = await file.text();
  const parsed: unknown = JSON.parse(text);
  let records: unknown[] = [];

  if (Array.isArray(parsed)) {
    records = parsed;
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    const arrayEntry = Object.values(obj).find((v) => Array.isArray(v));
    if (arrayEntry && Array.isArray(arrayEntry)) {
      records = arrayEntry;
    } else {
      records = [obj];
    }
  }

  const flattened = records
    .filter((item): item is Record<string, unknown> => item !== null && typeof item === 'object')
    .map((item) => flattenObject(item));

  const { columns, rows } = normalizeRowsAndColumns(flattened);
  if (columns.length === 0) {
    throw new Error('Could not locate a JSON array of records to convert into a table.');
  }
  return {
    fileName: file.name,
    format: 'json',
    columns,
    rows,
    extractionMethod: 'JSON record flattener (Python equivalent: pandas.json_normalize)',
    extractionNotes: [
      `Parsed ${rows.length} JSON records across ${columns.length} flattened fields.`,
    ],
    sourceLabel: 'Uploaded JSON',
  };
}

async function parseDocxFile(file: File): Promise<RawDataset> {
  const buf = await file.arrayBuffer();
  const result = await mammoth.convertToHtml({ arrayBuffer: buf });
  const parser = new DOMParser();
  const doc = parser.parseFromString(result.value, 'text/html');
  const tables = Array.from(doc.querySelectorAll('table'));

  if (tables.length > 0) {
    // Select the largest table by total cell count
    let bestTable = tables[0];
    let bestScore = 0;
    for (const tbl of tables) {
      const score = tbl.querySelectorAll('tr').length * Math.max(1, tbl.querySelectorAll('tr:first-child td, tr:first-child th').length);
      if (score > bestScore) {
        bestScore = score;
        bestTable = tbl;
      }
    }
    const matrix: string[][] = Array.from(bestTable.querySelectorAll('tr')).map((tr) =>
      Array.from(tr.querySelectorAll('th, td')).map((cell) => (cell.textContent ?? '').trim()),
    );
    const { columns, rows } = matrixToDataset(matrix);
    if (columns.length > 0 && rows.length > 0) {
      return {
        fileName: file.name,
        format: 'docx',
        columns,
        rows,
        tableCount: tables.length,
        extractionMethod: 'Mammoth HTML table parser (Python equivalent: python-docx doc.tables)',
        extractionNotes: [
          `Detected ${tables.length} Word table(s); reconstructed primary table with ${rows.length} rows and ${columns.length} columns.`,
        ],
        sourceLabel: 'Uploaded DOCX',
      };
    }
  }

  // Fallback: extract structured paragraphs split by tabs, pipes, or commas
  const paragraphs = Array.from(doc.querySelectorAll('p'))
    .map((p) => (p.textContent ?? '').trim())
    .filter((line) => line.length > 0);
  const delimitedLines = paragraphs.filter((line) => line.includes('\t') || line.includes('|') || line.includes(','));
  if (delimitedLines.length >= 2) {
    const sep = delimitedLines[0].includes('|') ? '|' : delimitedLines[0].includes('\t') ? '\t' : ',';
    const matrix = delimitedLines.map((line) => line.split(sep).map((c) => c.trim()));
    const { columns, rows } = matrixToDataset(matrix);
    if (columns.length > 0 && rows.length > 0) {
      return {
        fileName: file.name,
        format: 'docx',
        columns,
        rows,
        tableCount: 0,
        extractionMethod: 'Paragraph delimiter reconstruction (fallback when no Word grid table exists)',
        extractionNotes: [
          `No native Word table found; parsed ${rows.length} delimited rows using "${sep === '\t' ? 'TAB' : sep}" separator.`,
        ],
        sourceLabel: 'Uploaded DOCX',
      };
    }
  }

  throw new Error('No tabular data or delimited rows could be extracted from this Word document.');
}

interface PositionedToken {
  text: string;
  x: number;
  y: number;
}

async function parsePdfFile(file: File): Promise<RawDataset> {
  const buf = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buf) });
  const pdf = await loadingTask.promise;

  const allMatrixRows: string[][] = [];
  const allTokenXCenters: number[] = [];
  const pageLineGroups: PositionedToken[][][] = [];

  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const textContent = await page.getTextContent();
    const tokens: PositionedToken[] = [];

    for (const item of textContent.items) {
      if ('str' in item && item.str.trim() !== '') {
        const x = item.transform[4];
        const y = Math.round(item.transform[5] * 10) / 10;
        tokens.push({ text: item.str.trim(), x, y });
      }
    }

    // Group tokens into horizontal rows using Y tolerance of 4pt
    tokens.sort((a, b) => b.y - a.y || a.x - b.x);
    const lines: PositionedToken[][] = [];
    for (const tok of tokens) {
      const lastLine = lines[lines.length - 1];
      if (lastLine && Math.abs(lastLine[0].y - tok.y) <= 4.5) {
        lastLine.push(tok);
      } else {
        lines.push([tok]);
      }
    }

    // Merge tokens that are very close horizontally inside the same cell
    const mergedLines = lines.map((line) => {
      line.sort((a, b) => a.x - b.x);
      const merged: PositionedToken[] = [];
      for (const tok of line) {
        const prev = merged[merged.length - 1];
        if (prev && tok.x - prev.x < Math.max(22, prev.text.length * 5.8)) {
          prev.text = `${prev.text} ${tok.text}`.replace(/\s+/g, ' ');
        } else {
          merged.push({ ...tok });
          allTokenXCenters.push(tok.x);
        }
      }
      return merged;
    });

    pageLineGroups.push(mergedLines);
  }

  // Filter out likely title/footer single-token lines
  const tabularLines = pageLineGroups.flat().filter((line) => line.length >= 2);
  if (tabularLines.length < 2) {
    throw new Error('Could not reconstruct a multi-column table from this PDF. It may be scanned or image-only.');
  }

  // Cluster X coordinates to infer column boundaries
  const sortedX = tabularLines
    .flatMap((line) => line.map((t) => t.x))
    .sort((a, b) => a - b);

  const colAnchors: number[] = [];
  const xTolerance = 26;
  for (const x of sortedX) {
    const existingIdx = colAnchors.findIndex((anchor) => Math.abs(anchor - x) <= xTolerance);
    if (existingIdx === -1) {
      colAnchors.push(x);
    } else {
      colAnchors[existingIdx] = (colAnchors[existingIdx] + x) / 2;
    }
  }
  colAnchors.sort((a, b) => a - b);

  for (const line of tabularLines) {
    const rowArr = new Array(colAnchors.length).fill('');
    for (const tok of line) {
      let nearestIdx = 0;
      let nearestDist = Infinity;
      for (let i = 0; i < colAnchors.length; i++) {
        const d = Math.abs(colAnchors[i] - tok.x);
        if (d < nearestDist) {
          nearestDist = d;
          nearestIdx = i;
        }
      }
      rowArr[nearestIdx] = rowArr[nearestIdx] ? `${rowArr[nearestIdx]} ${tok.text}` : tok.text;
    }
    allMatrixRows.push(rowArr);
  }

  const { columns, rows } = matrixToDataset(allMatrixRows);
  if (columns.length === 0 || rows.length === 0) {
    throw new Error('PDF text was found, but no consistent table structure could be reconstructed.');
  }

  return {
    fileName: file.name,
    format: 'pdf',
    columns,
    rows,
    pageCount: pdf.numPages,
    extractionMethod: 'PDF.js coordinate-clustered table extractor (Python equivalent: pdfplumber)',
    extractionNotes: [
      `Scanned ${pdf.numPages} page(s) and aligned ${allTokenXCenters.length} positioned text spans into ${colAnchors.length} column anchors.`,
      `Reconstructed ${rows.length} structured rows across ${columns.length} columns.`,
    ],
    sourceLabel: 'Uploaded PDF',
  };
}

export async function loadAnyFormat(file: File): Promise<RawDataset> {
  const format = detectFormat(file.name);
  switch (format) {
    case 'csv':
      return parseCsvFile(file);
    case 'xlsx':
      return parseExcelFile(file);
    case 'json':
      return parseJsonFile(file);
    case 'docx':
      return parseDocxFile(file);
    case 'pdf':
      return parsePdfFile(file);
  }
}

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function displayCell(val: CellValue): string {
  if (val === null || val === undefined) return '';
  return String(val);
}

export function getExportFileName(originalFileName: string, format: FileFormat): string {
  const base = originalFileName.replace(/\.[^/.]+$/, '').replace(/[^a-zA-Z0-9_-]+/g, '_') || 'dataset';
  return `cleaned_${base}${FORMAT_META[format].extension}`;
}

export async function exportSameFormat(
  columns: string[],
  rows: DataRow[],
  originalFileName: string,
  format: FileFormat,
): Promise<string> {
  const outName = getExportFileName(originalFileName, format);
  const orderedRows = rows.map((row) => {
    const o: Record<string, CellValue> = {};
    for (const col of columns) o[col] = row[col] ?? null;
    return o;
  });

  if (format === 'csv') {
    const csv = Papa.unparse({
      fields: columns,
      data: orderedRows.map((r) => columns.map((c) => displayCell(r[c]))),
    });
    triggerDownload(new Blob([csv], { type: FORMAT_META.csv.mimeType }), outName);
    return outName;
  }

  if (format === 'json') {
    const json = JSON.stringify(orderedRows, null, 2);
    triggerDownload(new Blob([json], { type: FORMAT_META.json.mimeType }), outName);
    return outName;
  }

  if (format === 'xlsx') {
    const ws = XLSX.utils.json_to_sheet(orderedRows, { header: columns });
    ws['!cols'] = columns.map((col) => {
      const maxLen = Math.max(
        col.length,
        ...orderedRows.slice(0, 100).map((r) => displayCell(r[col]).length),
      );
      return { wch: Math.min(36, Math.max(12, maxLen + 3)) };
    });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Cleaned_Data');
    const outBuf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    triggerDownload(new Blob([outBuf], { type: FORMAT_META.xlsx.mimeType }), outName);
    return outName;
  }

  if (format === 'docx') {
    const borderSpec = {
      style: BorderStyle.SINGLE,
      size: 4,
      color: 'CBD5E1',
    };
    const headerRow = new TableRow({
      tableHeader: true,
      children: columns.map(
        (col) =>
          new TableCell({
            shading: { type: ShadingType.CLEAR, fill: '0F4C81', color: 'auto' },
            borders: { top: borderSpec, bottom: borderSpec, left: borderSpec, right: borderSpec },
            children: [
              new Paragraph({
                alignment: AlignmentType.LEFT,
                children: [new TextRun({ text: col, bold: true, color: 'FFFFFF', size: 18 })],
              }),
            ],
          }),
      ),
    });

    const dataRows = orderedRows.map(
      (r, idx) =>
        new TableRow({
          children: columns.map(
            (col) =>
              new TableCell({
                shading:
                  idx % 2 === 1
                    ? { type: ShadingType.CLEAR, fill: 'F8FAFC', color: 'auto' }
                    : undefined,
                borders: { top: borderSpec, bottom: borderSpec, left: borderSpec, right: borderSpec },
                children: [
                  new Paragraph({
                    children: [new TextRun({ text: displayCell(r[col]), size: 17, color: '0F172A' })],
                  }),
                ],
              }),
          ),
        }),
    );

    const doc = new Document({
      sections: [
        {
          properties: {
            page: {
              size: {
                orientation: columns.length > 5 ? 'landscape' : 'portrait',
              },
            },
          },
          children: [
            new Paragraph({
              heading: HeadingLevel.HEADING_1,
              children: [new TextRun({ text: `Cleaned Dataset — ${originalFileName}`, size: 28, bold: true })],
            }),
            new Paragraph({
              spacing: { after: 200 },
              children: [
                new TextRun({
                  text: `${orderedRows.length} rows  ·  ${columns.length} columns  ·  Prepared via 6-stage ML preprocessing pipeline`,
                  size: 18,
                  color: '475569',
                }),
              ],
            }),
            new Table({
              width: { size: 100, type: WidthType.PERCENTAGE },
              rows: [headerRow, ...dataRows],
            }),
          ],
        },
      ],
    });

    const blob = await Packer.toBlob(doc);
    triggerDownload(blob, outName);
    return outName;
  }

  // PDF reconstruction via jsPDF + AutoTable
  const orientation = columns.length > 5 ? 'landscape' : 'portrait';
  const doc = new jsPDF({ orientation, unit: 'pt', format: 'a4' });
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(15, 23, 42);
  doc.text(`Cleaned Dataset: ${originalFileName}`, 36, 36);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `${orderedRows.length} rows  ·  ${columns.length} columns  ·  Leak-free 6-stage ML cleaning pipeline`,
    36,
    52,
  );

  autoTable(doc, {
    startY: 66,
    head: [columns],
    body: orderedRows.map((r) => columns.map((c) => displayCell(r[c]))),
    theme: 'grid',
    styles: {
      fontSize: columns.length > 8 ? 6.5 : 7.5,
      cellPadding: 4,
      textColor: [15, 23, 42],
      lineColor: [203, 213, 225],
      lineWidth: 0.4,
      overflow: 'linebreak',
    },
    headStyles: {
      fillColor: [15, 76, 129],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    margin: { left: 36, right: 36, bottom: 36 },
    didDrawPage: (data) => {
      const pageNum = doc.getNumberOfPages();
      doc.setFontSize(8);
      doc.setTextColor(100, 116, 139);
      doc.text(
        `Page ${data.pageNumber} of ${pageNum}`,
        doc.internal.pageSize.getWidth() - 36,
        doc.internal.pageSize.getHeight() - 18,
        { align: 'right' },
      );
    },
  });

  doc.save(outName);
  return outName;
}
