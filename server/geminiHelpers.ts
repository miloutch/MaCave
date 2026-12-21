export const GEMINI_MODEL_CHAIN = ['gemini-helium', 'gemini-3.5-flash-lite'] as const;
export const VOICE_MODEL_CHAIN = [
  'gemini-4-hydrogen',
  'gemini-helium',
  'gemini-3.5-flash-lite',
] as const;

export type GeminiModelId = string;

interface ErrorLike {
  status?: number;
  code?: string | number;
  message?: string;
  headers?: Headers | { get?: (name: string) => string | null } | Record<string, string>;
  error?: {
    error?: {
      message?: string;
      code?: string;
    };
  };
}

export function extractGeminiStatus(err: unknown): number {
  if (err && typeof err === 'object') {
    const e = err as ErrorLike;
    if (typeof e.status === 'number' && e.status >= 400 && e.status < 600) {
      return e.status;
    }
  }
  const raw = err instanceof Error ? err.message : String(err);
  const statusMatch = raw.match(/\b(400|401|403|404|429|500|503)\b/);
  return statusMatch ? Number(statusMatch[1]) : 500;
}

export function extractGeminiRawMessage(err: unknown): string {
  if (err && typeof err === 'object') {
    const e = err as ErrorLike;
    if (typeof e.error?.error?.message === 'string' && e.error.error.message.trim()) {
      return e.error.error.message.trim();
    }
    if (typeof e.message === 'string' && e.message.trim()) {
      return e.message.trim();
    }
  }
  return err instanceof Error ? err.message : String(err);
}

export function formatSecondsFrench(totalSeconds: number): string {
  const secs = Math.max(0, Math.round(totalSeconds));
  if (secs < 60) return `${secs} s`;
  const hours = Math.floor(secs / 3600);
  const minutes = Math.floor((secs % 3600) / 60);
  if (hours > 0 && minutes > 0) return `${hours} h ${minutes} min`;
  if (hours > 0) return `${hours} h`;
  return `${minutes} min`;
}

export function extractRetryAfterHint(err: unknown): string | null {
  const raw = extractGeminiRawMessage(err);
  const msgMatch = raw.match(/retry in\s+([0-9]+h)?([0-9]+m)?([0-9]+s)?/i);
  if (msgMatch && (msgMatch[1] || msgMatch[2] || msgMatch[3])) {
    const h = msgMatch[1] ? parseInt(msgMatch[1], 10) : 0;
    const m = msgMatch[2] ? parseInt(msgMatch[2], 10) : 0;
    const s = msgMatch[3] ? parseInt(msgMatch[3], 10) : 0;
    const total = h * 3600 + m * 60 + s;
    if (total > 0) return formatSecondsFrench(total);
  }

  if (err && typeof err === 'object') {
    const headers = (err as ErrorLike).headers;
    if (headers) {
      let val: string | null = null;
      if (typeof (headers as Headers).get === 'function') {
        val = (headers as Headers).get('retry-after');
      } else if (typeof headers === 'object') {
        const rec = headers as Record<string, string>;
        val = rec['retry-after'] ?? rec['Retry-After'] ?? null;
      }
      if (val && /^\d+$/.test(val.trim())) {
        return formatSecondsFrench(Number(val.trim()));
      }
    }
  }
  return null;
}

export function isRetryableQuotaOrDemandError(err: unknown): boolean {
  const status = extractGeminiStatus(err);
  if (status === 429 || status === 503) return true;
  const raw = extractGeminiRawMessage(err).toUpperCase();
  return (
    raw.includes('RESOURCE_EXHAUSTED') ||
    raw.includes('TOO_MANY_REQUESTS') ||
    raw.includes('RATE LIMIT EXCEEDED') ||
    raw.includes('HIGH DEMAND')
  );
}

export function formatGeminiError(
  err: unknown,
  model?: string
): { status: number; code: string; message: string; retryAfter?: string | null; model?: string } {
  const status = extractGeminiStatus(err);
  const raw = extractGeminiRawMessage(err);
  const upper = raw.toUpperCase();

  if (upper.includes('API_KEY_INVALID') || status === 401) {
    return {
      status: 400,
      code: 'API_KEY_INVALID',
      model,
      message: 'Clé API Gemini invalide. Vérifiez GEMINI_API_KEY dans les paramètres Secrets.',
    };
  }
  if (upper.includes('PERMISSION_DENIED') || status === 403) {
    return {
      status: 403,
      code: 'PERMISSION_DENIED',
      model,
      message: 'Accès refusé par l’API Gemini. Vérifiez la validité de la clé dans les paramètres Secrets.',
    };
  }
  if (upper.includes('NOT_FOUND') || status === 404) {
    return {
      status: 404,
      code: 'MODEL_NOT_FOUND',
      model,
      message: `Modèle Gemini introuvable${model ? ` (${model})` : ''} : ${raw.slice(0, 180)}`,
    };
  }
  if (upper.includes('RESOURCE_EXHAUSTED') || upper.includes('TOO_MANY_REQUESTS') || status === 429) {
    const retryAfter = extractRetryAfterHint(err);
    const limitMatch = raw.match(/limit:\s*([^)]+)/i);
    const modelMatch = raw.match(/for model\s+([a-z0-9._-]+)/i);
    const reportedModel = modelMatch?.[1] || model || 'Gemini';
    const limitText = limitMatch ? ` (${limitMatch[1].trim()})` : '';
    const retryText = retryAfter ? ` Réessai possible dans ${retryAfter}.` : '';
    return {
      status: 429,
      code: 'GEMINI_QUOTA_EXCEEDED',
      model: reportedModel,
      retryAfter,
      message: `Quota renvoyé par l’API Gemini atteint pour ${reportedModel}${limitText}.${retryText} Vous pouvez utiliser une clé facturée dans Paramètres > Secrets pour lever cette limite gratuite.`,
    };
  }
  if (status === 503 || upper.includes('HIGH DEMAND')) {
    return {
      status: 503,
      code: 'GEMINI_UNAVAILABLE',
      model,
      message: `Le modèle Gemini${model ? ` (${model})` : ''} connaît une forte affluence temporaire. Réessayez dans quelques instants.`,
    };
  }
  return {
    status: status >= 400 && status < 600 ? status : 500,
    code: 'GEMINI_ERROR',
    model,
    message: `Erreur du service Gemini : ${raw.slice(0, 240)}`,
  };
}

/**
 * Call Gemini using the configured model chain with NO app-side quota.
 * Falls back to `gemini-3.5-flash-lite` only when Gemini itself reports 429 (quota) or 503 (high demand).
 */
export async function runGeminiWithFallback<T>(
  operation: (model: GeminiModelId) => Promise<T>,
  models: readonly GeminiModelId[] = GEMINI_MODEL_CHAIN
): Promise<{ value: T; model: GeminiModelId }> {
  let lastError: unknown = null;
  let lastModel: GeminiModelId = models[0];

  for (let i = 0; i < models.length; i++) {
    const model = models[i];
    lastModel = model;
    try {
      const value = await operation(model);
      return { value, model };
    } catch (err) {
      lastError = err;
      const hasNext = i < models.length - 1;
      if (hasNext && isRetryableQuotaOrDemandError(err)) {
        continue;
      }
      throw Object.assign(err instanceof Error ? err : new Error(String(err)), {
        geminiModel: lastModel,
      });
    }
  }

  throw Object.assign(lastError instanceof Error ? lastError : new Error('Gemini unavailable'), {
    geminiModel: lastModel,
  });
}
