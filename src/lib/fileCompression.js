/**
 * Lossless client-side file & payload compression using native Web CompressionStream (gzip).
 * Reduces storage/transfer weight without losing file content.
 */

function bytesToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function readAsDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read file.'));
    reader.readAsDataURL(blob);
  });
}

async function gzipBytes(bytes) {
  if (typeof CompressionStream === 'undefined') return null;
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
  const buffer = await new Response(stream).arrayBuffer();
  return new Uint8Array(buffer);
}

export async function decompressDataUrl(dataUrl) {
  if (!String(dataUrl || '').startsWith('data:application/gzip;base64,')) return dataUrl;
  if (typeof DecompressionStream === 'undefined') return dataUrl;
  const b64 = dataUrl.split(',')[1] || '';
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  const buffer = await new Response(stream).arrayBuffer();
  return URL.createObjectURL(new Blob([buffer]));
}

export async function decompressGzipBlob(blob, type = 'application/octet-stream') {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('This browser cannot open compressed course files. Download the .gz file and extract it locally.');
  }
  const stream = blob.stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream, { headers: { 'Content-Type': type } }).blob();
}

export function formatBytes(bytes) {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export async function compressFileLossless(file) {
  if (!file) throw new Error('No file selected.');
  const originalSize = file.size;
  const buffer = await file.arrayBuffer();
  const rawBytes = new Uint8Array(buffer);

  // Try lossless gzip compression first
  const gz = await gzipBytes(rawBytes).catch(() => null);
  if (gz && gz.length < rawBytes.length * 0.92) {
    const dataUrl = `data:application/gzip;base64,${bytesToBase64(gz)}`;
    const savedPercent = Math.round(((originalSize - gz.length) / Math.max(originalSize, 1)) * 100);
    return {
      dataUrl,
      fileName: file.name,
      originalSize,
      compressedSize: gz.length,
      savedPercent,
      compressed: true,
    };
  }

  // Fallback: store exact original file as Data URL without content loss
  const dataUrl = await readAsDataUrl(file);
  return {
    dataUrl,
    fileName: file.name,
    originalSize,
    compressedSize: originalSize,
    savedPercent: 0,
    compressed: false,
  };
}
