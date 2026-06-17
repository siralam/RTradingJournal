import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import {
  detectFileKind,
  fileToPlainText,
  FileConversionError,
} from '../src/import/ai/file-to-text';

/**
 * Dev CLI to eyeball the csv/xlsx → plaintext conversion on a real file:
 *
 *   npm run import:convert -- /path/to/your-file.xlsx
 *
 * Prints the exact text the (deferred) AI extraction would receive. Verification
 * aid only — not used by the running server.
 */
async function main(): Promise<void> {
  const path = process.argv[2];
  if (!path) {
    console.error('Usage: npm run import:convert -- <path-to .csv|.xlsx>');
    process.exitCode = 1;
    return;
  }

  const kind = detectFileKind(basename(path));
  if (!kind) {
    console.error(`Unsupported file type (need .csv or .xlsx): ${path}`);
    process.exitCode = 1;
    return;
  }

  const buffer = readFileSync(path);
  try {
    const text = await fileToPlainText(buffer, kind);
    process.stdout.write(text + '\n');
  } catch (error) {
    if (error instanceof FileConversionError) {
      console.error(`Conversion failed [${error.code}]: ${error.message}`);
      process.exitCode = 1;
      return;
    }
    throw error;
  }
}

void main();
