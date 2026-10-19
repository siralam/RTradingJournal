import { sniffImage } from './image-sniff';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00]);

function riff(fourCC: string): Buffer {
  const buffer = Buffer.alloc(16);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(8, 4);
  buffer.write(fourCC, 8, 'ascii');
  return buffer;
}

describe('sniffImage', () => {
  it('identifies PNG, JPEG and WebP', () => {
    expect(sniffImage(PNG)).toEqual({
      mimeType: 'image/png',
      extension: 'png',
    });
    expect(sniffImage(JPEG)).toEqual({
      mimeType: 'image/jpeg',
      extension: 'jpg',
    });
    expect(sniffImage(riff('WEBP'))).toEqual({
      mimeType: 'image/webp',
      extension: 'webp',
    });
  });

  it('rejects another RIFF container that is not WebP', () => {
    // Checking only the "RIFF" marker would accept an AVI or a WAV as an image.
    expect(sniffImage(riff('AVI '))).toBeNull();
    expect(sniffImage(riff('WAVE'))).toBeNull();
  });

  it('rejects SVG - an XML document that can carry script', () => {
    expect(
      sniffImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg">')),
    ).toBeNull();
    expect(sniffImage(Buffer.from('<?xml version="1.0"?><svg/>'))).toBeNull();
  });

  it('rejects other real formats we do not accept', () => {
    expect(sniffImage(Buffer.from('GIF89a'))).toBeNull();
    expect(sniffImage(Buffer.from('%PDF-1.7'))).toBeNull();
    expect(sniffImage(Buffer.from('PK'))).toBeNull();
    expect(sniffImage(Buffer.from('<!DOCTYPE html>'))).toBeNull();
  });

  it('rejects empty and truncated buffers instead of guessing', () => {
    expect(sniffImage(Buffer.alloc(0))).toBeNull();
    expect(sniffImage(Buffer.from([0x89, 0x50]))).toBeNull();
    expect(sniffImage(Buffer.from([0xff, 0xd8]))).toBeNull();
    // "RIFF" present but the buffer ends before the WEBP marker.
    expect(sniffImage(Buffer.from('RIFF____WEB'))).toBeNull();
  });

  it('ignores the file name - a .png holding a JPEG is a JPEG', () => {
    // The function takes bytes only; this pins that nothing about the
    // client's naming can reach the decision.
    expect(sniffImage(JPEG)?.mimeType).toBe('image/jpeg');
  });
});
