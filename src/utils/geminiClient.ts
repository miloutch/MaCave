import type {
  CompactStockItem,
  GeminiBatchEnrichmentItem,
  GeminiVoiceParseResult,
  GeminiWineEnrichment,
  SommelierResult,
  Wine,
} from '../types/cellar';

export async function checkGeminiStatus(): Promise<boolean> {
  try {
    const res = await fetch('/api/gemini/status');
    if (!res.ok) return false;
    const data = (await res.json()) as { configured?: boolean };
    return Boolean(data.configured);
  } catch {
    return false;
  }
}

export async function transcribeVoiceAudio(
  audioDataUrl: string,
  cellarHints?: string[]
): Promise<string> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 25_000);
  try {
    const res = await fetch('/api/gemini/transcribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        audioDataUrl,
        ...(cellarHints && cellarHints.length > 0 ? { cellarHints } : {}),
      }),
      signal: controller.signal,
    });
    const payload = (await res.json().catch(() => ({}))) as {
      transcript?: string;
      error?: string;
    };
    if (!res.ok || !payload.transcript) {
      const err = new Error(payload.error || 'Impossible de transcrire l’enregistrement vocal.');
      Object.assign(err, { status: res.status });
      throw err;
    }
    return payload.transcript;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('La transcription a pris trop de temps. Réessayez avec une phrase plus courte.');
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function parseVoiceWineCommand(params: {
  transcript: string;
  availableZones?: string[];
}): Promise<GeminiVoiceParseResult> {
  const res = await fetch('/api/gemini/voice-parse', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const payload = (await res.json().catch(() => ({}))) as {
    result?: GeminiVoiceParseResult;
    error?: string;
  };
  if (!res.ok || !payload.result) {
    throw new Error(payload.error || 'Impossible d’analyser la commande vocale avec Gemini.');
  }
  return payload.result;
}

export async function enrichWineWithGemini(params: {
  query?: string;
  imageDataUrl?: string;
  existingWine?: Partial<Wine>;
}): Promise<GeminiWineEnrichment> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 35_000);
  try {
    const res = await fetch('/api/gemini/enrich', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
      signal: controller.signal,
    });
    const payload = (await res.json().catch(() => ({}))) as {
      result?: GeminiWineEnrichment;
      error?: string;
    };
    if (!res.ok || !payload.result) {
      const err = new Error(payload.error || 'Impossible de contacter le service Gemini.');
      Object.assign(err, { status: res.status });
      throw err;
    }
    return payload.result;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('L’analyse de l’étiquette a pris trop de temps. Réessayez.');
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function enrichWinesBatchWithGemini(
  wines: Wine[]
): Promise<GeminiBatchEnrichmentItem[]> {
  const res = await fetch('/api/gemini/enrich-batch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ wines }),
  });
  const payload = (await res.json().catch(() => ({}))) as {
    results?: GeminiBatchEnrichmentItem[];
    error?: string;
  };
  if (!res.ok || !Array.isArray(payload.results)) {
    throw new Error(payload.error || 'Impossible d’enrichir le lot via Gemini.');
  }
  return payload.results;
}

export async function askSommelierWithGemini(params: {
  dishText?: string;
  imageDataUrl?: string;
  mode: 'ready' | 'all';
  occasion: 'daily' | 'family' | 'grand';
  inventory: CompactStockItem[];
}): Promise<SommelierResult> {
  const res = await fetch('/api/gemini/sommelier', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const payload = (await res.json().catch(() => ({}))) as {
    result?: SommelierResult;
    error?: string;
  };
  if (!res.ok || !payload.result) {
    throw new Error(payload.error || 'Impossible d’obtenir les recommandations du Sommelier.');
  }
  return payload.result;
}

/**
 * Convert an uploaded image File into a compressed base64 data URL (max 1280px)
 * so label and menu photos stay fast and well under body size limits.
 */
export function readImageAsDataUrl(file: File, maxDimension = 1280): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Impossible de lire le fichier image.'));
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const img = new Image();
      img.onerror = () => resolve(result);
      img.onload = () => {
        const scale = Math.min(1, maxDimension / Math.max(img.width, img.height));
        if (scale >= 1 && file.size < 1_500_000) {
          resolve(result);
          return;
        }
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(result);
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.84));
      };
      img.src = result;
    };
    reader.readAsDataURL(file);
  });
}
