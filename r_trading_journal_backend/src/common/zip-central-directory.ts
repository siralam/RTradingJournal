/**
 * Shared, safety-critical ZIP central-directory LOCATION helpers, single-sourced
 * across this codebase's two ZIP readers so they cannot drift:
 *   - `import/ai/zip-inspect.ts` — the untrusted-upload zip-bomb guard (sums each
 *     entry's DECLARED uncompressed size; NEVER decompresses).
 *   - `market-data/hkex/hkex-zip.ts` — the trusted HKEX `.xlsx` entry extractor
 *     (finds one entry by name and inflates it).
 *
 * Locating the End-Of-Central-Directory record (VALIDATED by its comment length)
 * and detecting ZIP64 are a fixed-by-the-ZIP-spec invariant BOTH readers need
 * IDENTICALLY — and are exactly the safety-critical part that had drifted (the
 * HKEX reader once lacked the EOCD-comment validation + ZIP64 rejection). The
 * per-entry central-directory WALK stays in each reader because their per-entry
 * ACTIONS differ (sum-declared-size vs find-by-name-then-inflate); per
 * `technical-best-practises.md` we extract ONLY the genuinely-identical,
 * stable-by-spec slice, not the adjacent code that differs per caller. See the
 * header of market-data/hkex/hkex-zip.ts.
 *
 * These helpers RETURN values (they never throw a reader-specific error) so each
 * caller raises its own error type / code.
 */

export const ZIP_EOCD_SIG = 0x06054b50; // End of central directory
export const ZIP_CDH_SIG = 0x02014b50; // Central-directory file header
export const ZIP_EOCD_MIN_SIZE = 22; // EOCD record without a trailing comment
export const ZIP_CDH_MIN_SIZE = 46; // CDH without name/extra/comment
/** A per-entry 32-bit size field of this value means the real size is in a ZIP64 record. */
export const ZIP64_SIZE_SENTINEL = 0xffffffff;

const ZIP64_EOCD_LOCATOR_SIG = 0x07064b50;
const MAX_COMMENT = 0xffff; // EOCD comment length is a u16
const U16_MAX = 0xffff; // ZIP64 sentinel in the 16-bit entry count

/**
 * Backward-scan for a VALID EOCD record. The record lies within the last
 * `22 + comment(≤65535)` bytes; a candidate signature is accepted ONLY when its
 * declared comment length lands exactly at the buffer end — this rejects a stray
 * `0x06054b50` that happens to appear inside compressed data. Returns the EOCD
 * offset, or -1 if none is found.
 */
export function findEocd(buffer: Buffer): number {
  const start = buffer.length - ZIP_EOCD_MIN_SIZE;
  if (start < 0) return -1;
  const earliest = Math.max(0, buffer.length - ZIP_EOCD_MIN_SIZE - MAX_COMMENT);
  for (let i = start; i >= earliest; i--) {
    if (buffer.readUInt32LE(i) !== ZIP_EOCD_SIG) continue;
    const commentLen = buffer.readUInt16LE(i + 20);
    if (i + ZIP_EOCD_MIN_SIZE + commentLen === buffer.length) return i;
  }
  return -1;
}

/**
 * True if the archive uses ZIP64, detected via the locator signature in the 20
 * bytes before the EOCD OR a ZIP64 sentinel in the EOCD's own total-entries /
 * cd-size / cd-offset fields. Both readers reject ZIP64 (a legitimate xlsx at
 * these sizes is never ZIP64), so callers throw their own error on `true`.
 */
export function usesZip64(buffer: Buffer, eocd: number): boolean {
  if (eocd >= 20 && buffer.readUInt32LE(eocd - 20) === ZIP64_EOCD_LOCATOR_SIG) {
    return true;
  }
  const totalEntries = buffer.readUInt16LE(eocd + 10);
  const cdSize = buffer.readUInt32LE(eocd + 12);
  const cdOffset = buffer.readUInt32LE(eocd + 16);
  return (
    totalEntries === U16_MAX ||
    cdSize === ZIP64_SIZE_SENTINEL ||
    cdOffset === ZIP64_SIZE_SENTINEL
  );
}
