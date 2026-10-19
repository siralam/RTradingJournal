import { inflateRawSync } from 'node:zlib';
import {
  findEocd,
  usesZip64,
  ZIP_CDH_SIG,
  ZIP_CDH_MIN_SIZE,
  ZIP64_SIZE_SENTINEL,
} from '../../common/zip-central-directory';

/**
 * Minimal, dependency-free ZIP single-entry extractor for the HKEX `.xlsx` file.
 *
 * WHY not exceljs (the house xlsx reader): HKEX's `ListOfSecurities.xlsx` stores
 * its sheet XML with an `x:` namespace PREFIX on every element plus a stale
 * `<dimension>` — both `Workbook.xlsx.load()` and the streaming `WorkbookReader`
 * choke on it ("Cannot read properties of undefined (reading 'sheets')"). So the
 * house reader cannot read this file at all.
 *
 * The safety-critical EOCD location (comment-validated) + ZIP64 detection are
 * shared with the import bomb-guard via `common/zip-central-directory.ts`, so the
 * two ZIP readers cannot drift (ADR-50). What is NOT shared is DECOMPRESSION:
 * `zip-inspect.ts` must NEVER inflate (its untrusted-upload invariant), whereas
 * this extractor's whole job is to inflate one entry. This file reads a TRUSTED
 * source (HKEX official, over HTTPS), so beyond the shared hardening a single
 * declared-and-actual uncompressed-size cap is enough.
 *
 * Supports only the two compression methods a real `.xlsx` uses (STORED=0,
 * DEFLATE=8); anything else throws. Every offset is bounds-checked against the
 * buffer so a malformed archive throws a controlled error, never an OOB read.
 */

const LOC_SIG = 0x04034b50; // Local file header signature
const LOC_MIN_SIZE = 30; // Local file header without name/extra

/** A controlled ZIP-extraction failure (never silent — surfaces loudly). */
export class HkexZipError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'HkexZipError';
  }
}

/**
 * Extract one ZIP entry by its EXACT name and return its UTF-8 text.
 *
 * @param buffer the whole `.xlsx` file
 * @param entryName e.g. `"xl/worksheets/sheet1.xml"`
 * @param maxUncompressedBytes reject an entry whose declared OR actual inflated
 *   size exceeds this (defence against a pathological inflate on a trusted-but-
 *   unexpected file)
 */
export function extractZipEntryText(
  buffer: Buffer,
  entryName: string,
  maxUncompressedBytes: number,
): string {
  const eocd = findEocd(buffer);
  if (eocd < 0)
    throw new HkexZipError('not a ZIP (no valid EOCD record found)');
  if (usesZip64(buffer, eocd)) {
    throw new HkexZipError('ZIP64 archives are not supported');
  }

  // The central directory sits immediately before the EOCD — anchor to
  // `eocd - cdSize` rather than trusting the raw offset field (matches the
  // hardened anchor in zip-inspect.ts).
  const cdSize = buffer.readUInt32LE(eocd + 12);
  const cdStart = eocd - cdSize;
  if (cdStart < 0) {
    throw new HkexZipError(
      'corrupt ZIP (central directory starts before the buffer)',
    );
  }

  let p = cdStart;
  while (
    p + ZIP_CDH_MIN_SIZE <= eocd &&
    buffer.readUInt32LE(p) === ZIP_CDH_SIG
  ) {
    const method = buffer.readUInt16LE(p + 10);
    const compSize = buffer.readUInt32LE(p + 20);
    const uncompSize = buffer.readUInt32LE(p + 24);
    const nameLen = buffer.readUInt16LE(p + 28);
    const extraLen = buffer.readUInt16LE(p + 30);
    const commentLen = buffer.readUInt16LE(p + 32);
    const localOff = buffer.readUInt32LE(p + 42);

    if (p + ZIP_CDH_MIN_SIZE + nameLen > buffer.length) {
      throw new HkexZipError(
        'corrupt ZIP (central-directory name runs past the buffer)',
      );
    }
    const name = buffer.toString(
      'utf8',
      p + ZIP_CDH_MIN_SIZE,
      p + ZIP_CDH_MIN_SIZE + nameLen,
    );

    if (name === entryName) {
      if (
        compSize === ZIP64_SIZE_SENTINEL ||
        uncompSize === ZIP64_SIZE_SENTINEL
      ) {
        throw new HkexZipError(`entry "${entryName}" uses ZIP64 sizes`);
      }
      if (uncompSize > maxUncompressedBytes) {
        throw new HkexZipError(
          `entry "${entryName}" declares ${uncompSize} bytes, over the ${maxUncompressedBytes}-byte cap`,
        );
      }
      // The LOCAL header carries its OWN name/extra lengths (which may differ
      // from the central directory's), so the data offset must come from it.
      if (
        localOff + LOC_MIN_SIZE > buffer.length ||
        buffer.readUInt32LE(localOff) !== LOC_SIG
      ) {
        throw new HkexZipError(
          `entry "${entryName}" has no valid local file header`,
        );
      }
      const lNameLen = buffer.readUInt16LE(localOff + 26);
      const lExtraLen = buffer.readUInt16LE(localOff + 28);
      const dataStart = localOff + LOC_MIN_SIZE + lNameLen + lExtraLen;
      const dataEnd = dataStart + compSize;
      if (dataEnd > buffer.length) {
        throw new HkexZipError(
          `entry "${entryName}" data runs past the buffer`,
        );
      }

      const comp = buffer.subarray(dataStart, dataEnd);
      let out: Buffer;
      if (method === 0) {
        out = comp; // STORED
      } else if (method === 8) {
        try {
          // maxOutputLength makes inflate THROW (not OOM) on a lying header.
          out = inflateRawSync(comp, { maxOutputLength: maxUncompressedBytes });
        } catch (err) {
          throw new HkexZipError(
            `entry "${entryName}" failed to inflate: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      } else {
        throw new HkexZipError(
          `entry "${entryName}" uses unsupported compression method ${method}`,
        );
      }
      // Cap the ACTUAL bytes too — STORED bypasses inflate's maxOutputLength, so
      // a header declaring a small size but carrying a large slice is caught here.
      if (out.length > maxUncompressedBytes) {
        throw new HkexZipError(
          `entry "${entryName}" is ${out.length} bytes, over the ${maxUncompressedBytes}-byte cap`,
        );
      }
      return out.toString('utf8');
    }

    p += ZIP_CDH_MIN_SIZE + nameLen + extraLen + commentLen;
  }

  throw new HkexZipError(`entry "${entryName}" not found in the ZIP`);
}
