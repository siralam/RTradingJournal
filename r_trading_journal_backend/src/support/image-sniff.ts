/**
 * The image types a screenshot may be, identified by their magic bytes.
 *
 * SVG is deliberately absent and must stay absent: it is an XML document that
 * can carry script, so an "image" upload would become stored HTML.
 */
export interface SniffedImage {
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  /** File extension for the stored object key, without a dot. */
  extension: 'png' | 'jpg' | 'webp';
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_SIGNATURE = [0xff, 0xd8, 0xff];

/**
 * Identifies an upload from its leading bytes, ignoring whatever the client
 * called it.
 *
 * The file name and the declared Content-Type are both attacker-controlled and
 * are never consulted: `evil.png` holding a PDF is a PDF, and the stored
 * object's ContentType must describe what is actually there.
 *
 * IMPORTANT - this is a PREFIX check, not a parse. A file with a valid PNG
 * header followed by arbitrary bytes passes. That residual is accepted
 * (ADR-74) because the bucket is private and the server never decodes the
 * image, and it rests on the returned mimeType being what the object is
 * STORED with: a polyglot served as `image/png` is not parsed as HTML by any
 * browser, because content sniffing only kicks in for a missing or generic
 * type.
 *
 * REQUIREMENT on every read path: serve the object with the STORED type plus
 * `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff` —
 * see `AdminController.getSupportRequestAttachment`, the only place that
 * hands these bytes back. That is not optional polish; it is the
 * belt-and-braces half of this residual, and serving the object bare would
 * satisfy the feature while quietly removing it. This is NOT a licence to
 * render an upload anywhere a browser would content-sniff it.
 *
 * Returns null when the bytes match nothing supported - including an empty or
 * truncated buffer, which must never be treated as "probably fine".
 */
export function sniffImage(buffer: Buffer): SniffedImage | null {
  if (startsWith(buffer, PNG_SIGNATURE)) {
    return { mimeType: 'image/png', extension: 'png' };
  }
  if (startsWith(buffer, JPEG_SIGNATURE)) {
    return { mimeType: 'image/jpeg', extension: 'jpg' };
  }
  if (isWebp(buffer)) {
    return { mimeType: 'image/webp', extension: 'webp' };
  }
  return null;
}

/**
 * WebP is a RIFF container, so BOTH markers must be checked: "RIFF" at 0 and
 * "WEBP" at 8. Testing only the first would accept every other RIFF file -
 * an AVI video, a WAV - as an image.
 */
function isWebp(buffer: Buffer): boolean {
  return (
    buffer.length >= 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  );
}

function startsWith(buffer: Buffer, signature: number[]): boolean {
  if (buffer.length < signature.length) return false;
  return signature.every((byte, index) => buffer[index] === byte);
}
