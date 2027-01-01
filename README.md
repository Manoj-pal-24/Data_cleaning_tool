# TableForge

TableForge is a browser-based data cleaning tool for tabular datasets. It extracts data from CSV, Excel, JSON, PDF, and Word files, runs a six-stage cleaning pipeline, and provides a cleaned export in the original format.

The uploaded dataset is processed in the browser. A Gemini API key is not required to use the cleaning, audit, export, or Python script features.

## Features

- Import `.csv`, `.xlsx`, `.xls`, `.json`, `.pdf`, and `.docx` files.
- Use a target column, train/test split, imputation, and outlier settings.
- Run this six-stage leak-aware pipeline:
  1. Ingest and extract the table.
  2. Clean the structure and schema.
  3. Standardize types and formats.
  4. Protect the target column and prevent leakage.
  5. Impute missing values and cap outliers.
  6. Export in the original file format.
- Inspect cleaned data, stage-by-stage changes, and a Markdown audit.
- Download the cleaned file and copy or download a generated Python pipeline.

## Requirements

- Node.js 20.19 or newer
- npm 10 or newer
- A modern browser such as Chrome, Edge, or Firefox

Node.js and npm are required only for local development. The application itself does not require a backend or database.

## Run Locally

From a terminal in the project directory:

```powershell
npm install
npm run dev
```

Open `http://localhost:3000` in your browser.

The development server is configured to listen on `0.0.0.0`, so it is also accessible from another device on the same network when that device can reach the host computer.

## Using TableForge

1. Upload a supported file with the upload panel.
2. Choose a target column if the dataset has one.
3. Configure the pipeline rules, including:
   - Numeric imputation
   - Categorical imputation
   - Missing-column threshold
   - Train split percentage
   - ID-column removal
   - Date and unit standardization
   - IQR outlier capping
4. Start the cleaning process and wait for all six stages to finish.
5. Review the pipeline, audit table, data grid, or generated Python script.
6. Export the cleaned dataset in its original format.

For PDF files, text-based tables work best. PDF extraction may fail for scanned or image-only documents. Word files with native tables are preferred over documents containing only plain text.

## Build for Production

Create a production build:

```powershell
npm run build
```

Preview the production build locally:

```powershell
npm run preview
```

The deployable static files are written to the `dist` directory.

## Useful Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the development server on port 3000 |
| `npm run build` | Create a production build |
| `npm run preview` | Preview the production build |
| `npm run lint` | Run TypeScript type checking |
| `npm run clean` | Remove generated build artifacts |
