import { API_BASE, getAuthToken } from './api';

/**
 * Compresses oversized phone photos on the client (max 1440px edge, ~0.82 quality)
 * so uploads complete in under a second like Facebook instead of sending multi-MB raw files.
 */
async function compressImageIfNeeded(file: File, maxEdge = 1440, quality = 0.82): Promise<Blob> {
  if (!file.type.startsWith('image/') || file.type === 'image/gif') {
    return file;
  }
  if (file.size < 260 * 1024) {
    return file;
  }
  try {
    const objectUrl = URL.createObjectURL(file);
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('decode failed'));
      el.src = objectUrl;
    });
    URL.revokeObjectURL(objectUrl);

    let { width, height } = img;
    if (width > maxEdge || height > maxEdge) {
      if (width >= height) {
        height = Math.round((height * maxEdge) / width);
        width = maxEdge;
      } else {
        width = Math.round((width * maxEdge) / height);
        height = maxEdge;
      }
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(img, 0, 0, width, height);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/webp', quality)
    );
    if (blob && blob.size > 0 && blob.size < file.size) {
      return blob;
    }
    const jpgBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', quality)
    );
    return jpgBlob && jpgBlob.size < file.size ? jpgBlob : file;
  } catch {
    return file;
  }
}

/**
 * Fast binary upload to /api/upload/raw (no base64 inflation, automatic photo compression).
 * Returns the uploaded `/media/...` URL.
 */
export async function fastUploadFile(
  file: File,
  kind: 'photo' | 'video' | 'audio'
): Promise<string> {
  const payloadBlob = kind === 'photo' ? await compressImageIfNeeded(file) : file;
  const contentType =
    payloadBlob.type ||
    file.type ||
    (kind === 'video' ? 'video/mp4' : kind === 'audio' ? 'audio/mpeg' : 'image/jpeg');

  const token = getAuthToken();
  const headers: Record<string, string> = {
    'Content-Type': contentType,
    'X-Upload-Kind': kind,
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${API_BASE}/api/upload/raw`, {
    method: 'POST',
    headers,
    body: payloadBlob,
  });

  if (res.ok) {
    const data = (await res.json()) as { url: string };
    return data.url;
  }

  // Surface validation error cleanly if server responded with JSON error
  const errData = await res.json().catch(() => ({} as { error?: string }));
  throw new Error(errData.error || `Upload failed (${res.status}).`);
}
