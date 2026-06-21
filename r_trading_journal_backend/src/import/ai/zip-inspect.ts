/**
 * Minimal, allocation-light inspector for the ZIP container an `.xlsx` file is.
 *
 * It reads ONLY the End-Of-Central-Directory record + the central-directory
 * entry headers — it NEVER decompresses — to sum each entry's DECLARED
 * uncompressed size. This is the primary zip-bomb guard: a single-layer xlsx
 * must declare honest uncompressed sizes for any unzipper to extract it, so an
 * honest-metadata bomb is rejected here BEFORE exceljs allocates a single
 * decompressed byte. A lying-metadata archive (declares small, inflates huge)
 * passes this check and is caught downstream by the during-parse row/cell/char
 * caps + the parse timeout in `file-to-text.ts`.
 *
 * ZIP64 (64-bit size fields) is rejected outright: a legitimate ≤2 MiB broker
 * export is never ZIP64, so its presence at this size is treated as unsupported
 * rather than parsing the 64-bit extra fields.
 *
 * The central-directory walk is bounded by the buffer (declared offsets/counts
 * are never trusted past the buffer end), so a crafted header cannot drive an
 * out-of-bounds read or an unbounded loop.
 */

export type ZipInspectErrorCode =
  | 'NOT_A_ZIP'
  | 'ZIP64_UNSUPPORTED'
  | 'TOO_MANY_ENTRIES'
  | 'DECLARED_SIZE_TOO_LARGE';

/** A controlled inspection failure carrying a machine code. */
export class ZipInspectError extends Error {
  constructor(
    public readonly code: ZipInspectErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ZipInspectError';
  }
}

// ZIP record signatures (stored little-endian as 32-bit).
const EOCD_SIG = 0x06054b50; // End of central directory
const CDH_SIG = 0x02014b50; // Central directory file header
const ZIP64_EOCD_LOCATOR_SIG = 0x07064b50;
const EOCD_MIN_SIZE = 22; // EOCD record without a trailing comment
const CDH_MIN_SIZE = 46; // Central-directory header without name/extra/comment
const MAX_COMMENT = 0xffff; // The EOCD comment length is a u16
const U32_MAX = 0xffffffff; // ZIP64 sentinel in a 32-bit size/offset field
const U16_MAX = 0xffff; // ZIP64 sentinel in the 16-bit entry count

export interface ZipInspectLimits {
  /** Reject when the archive declares more entries than this. */
  maxEntries: number;
  /** Reject when the summed declared uncompressed size exceeds this (bytes). */
  maxDeclaredUncompressedBytes: number;
}

export interface ZipInspectResult {
  entryCount: number;
  totalUncompressedBytes: number;
}

/**
 * Validate a buffer's ZIP central directory and return its entry count + summed
 * declared uncompressed size, or throw a `ZipInspectError`. Pure + synchronous;
 * does no decompression.
 */
export function inspectZip(
  buffer: Buffer,
  limits: ZipInspectLimits,
): ZipInspectResult {
  const eocd = findEocd(buffer);
  if (eocd < 0) {
    throw new ZipInspectError('NOT_A_ZIP', 'Not a valid zip/xlsx container');
  }

  // A ZIP64 EOCD locator sits in the 20 bytes immediately before the EOCD.
  if (eocd >= 20 && buffer.readUInt32LE(eocd - 20) === ZIP64_EOCD_LOCATOR_SIG) {
    throw new ZipInspectError(
      'ZIP64_UNSUPPORTED',
      'ZIP64 archives are not supported',
    );
  }

  const totalEntries = buffer.readUInt16LE(eocd + 10);
  const cdSize = buffer.readUInt32LE(eocd + 12);
  const cdOffset = buffer.readUInt32LE(eocd + 16);

  // ZIP64 sentinels in the EOCD fields → the real values live in a ZIP64 record.
  if (totalEntries === U16_MAX || cdSize === U32_MAX || cdOffset === U32_MAX) {
    throw new ZipInspectError(
      'ZIP64_UNSUPPORTED',
      'ZIP64 archives are not supported',
    );
  }
  if (totalEntries > limits.maxEntries) {
    throw new ZipInspectError(
      'TOO_MANY_ENTRIES',
      'Too many entries in the archive',
    );
  }

  // Anchor the walk to where the central directory ACTUALLY is — immediately
  // before the EOCD (`eocd - cdSize`) — NOT the raw `cdOffset` field. The spec
  // puts the CD right before the EOCD, so this is unambiguous; the stored
  // `cdOffset` is relative to the archive start and is WRONG when bytes are
  // prepended. exceljs's unzipper (jszip) silently offset-corrects to exactly
  // `eocd - cdSize`, so we MUST inspect that same directory — otherwise an
  // attacker prepends a prefix and plants a small-size DECOY central-directory
  // header at the raw `cdOffset` (passing this size check) while jszip reads the
  // real, huge CD elsewhere and decompresses it. (For a normal, un-prefixed
  // file `cdOffset === eocd - cdSize`, so the happy path is unchanged.)
  const cdStart = eocd - cdSize;
  if (cdStart < 0) {
    throw new ZipInspectError('NOT_A_ZIP', 'Central directory size is invalid');
  }

  // Walk the central directory, bounded by the buffer end at every step.
  let pos = cdStart;
  let total = 0;
  for (let seen = 0; seen < totalEntries; seen++) {
    if (pos < 0 || pos + CDH_MIN_SIZE > buffer.length) {
      throw new ZipInspectError('NOT_A_ZIP', 'Truncated central directory');
    }
    if (buffer.readUInt32LE(pos) !== CDH_SIG) {
      throw new ZipInspectError('NOT_A_ZIP', 'Corrupt central directory');
    }
    const uncompressed = buffer.readUInt32LE(pos + 24);
    if (uncompressed === U32_MAX) {
      throw new ZipInspectError(
        'ZIP64_UNSUPPORTED',
        'ZIP64 entry size is not supported',
      );
    }
    total += uncompressed;
    if (total > limits.maxDeclaredUncompressedBytes) {
      throw new ZipInspectError(
        'DECLARED_SIZE_TOO_LARGE',
        'Declared uncompressed size exceeds the cap',
      );
    }
    const nameLen = buffer.readUInt16LE(pos + 28);
    const extraLen = buffer.readUInt16LE(pos + 30);
    const commentLen = buffer.readUInt16LE(pos + 32);
    pos += CDH_MIN_SIZE + nameLen + extraLen + commentLen;
  }

  return { entryCount: totalEntries, totalUncompressedBytes: total };
}

/**
 * Scan backwards for the EOCD signature. The record is within the last
 * `22 + comment(≤65535)` bytes; we accept a match only when its declared
 * comment length lands exactly at the buffer end, which rejects a stray
 * signature that happens to appear inside compressed data.
 */
function findEocd(buffer: Buffer): number {
  const start = buffer.length - EOCD_MIN_SIZE;
  if (start < 0) return -1;
  const earliest = Math.max(0, buffer.length - EOCD_MIN_SIZE - MAX_COMMENT);
  for (let i = start; i >= earliest; i--) {
    if (buffer.readUInt32LE(i) !== EOCD_SIG) continue;
    const commentLen = buffer.readUInt16LE(i + 20);
    if (i + EOCD_MIN_SIZE + commentLen === buffer.length) return i;
  }
  return -1;
}
