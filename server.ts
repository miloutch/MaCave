import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import {
  autoFetchBestRealBottlePhoto,
  downloadSafeImageAsDataUrl,
  searchRealBottlePhotos,
} from './server/winePhotoFinder.ts';
import {
  findWineMarketPrice,
  type WinePriceEstimateResult,
} from './server/winePriceFinder.ts';
import {
  formatGeminiError,
  runGeminiWithFallback,
  VOICE_MODEL_CHAIN,
} from './server/geminiHelpers.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const rawGeminiApiKey = (process.env.GEMINI_API_KEY || process.env.API_GEMINI_KEY)?.trim() ?? '';
const hasGeminiKey = Boolean(rawGeminiApiKey && rawGeminiApiKey !== 'MY_GEMINI_API_KEY');

const sharedAi = hasGeminiKey
  ? new GoogleGenAI({
      apiKey: rawGeminiApiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    })
  : null;

// Audio transcription (gemini-3.5-transcribe) requires v1beta.
const audioAi = hasGeminiKey
  ? new GoogleGenAI({
      apiKey: rawGeminiApiKey,
      apiVersion: 'v1beta',
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    })
  : null;

function getGeminiClient(): GoogleGenAI | null {
  return sharedAi;
}

function getAudioGeminiClient(): GoogleGenAI | null {
  return audioAi;
}

function respondGeminiError(res: express.Response, err: unknown) {
  const model =
    err && typeof err === 'object' && 'geminiModel' in err && typeof (err as { geminiModel?: unknown }).geminiModel === 'string'
      ? (err as { geminiModel: string }).geminiModel
      : undefined;
  const formatted = formatGeminiError(err, model);
  res.status(formatted.status).json({
    error: formatted.message,
    code: formatted.code,
    model: formatted.model,
    retryAfter: formatted.retryAfter ?? null,
  });
}

function parseDataUrl(dataUrl: string): { mimeType: string; data: string } | null {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!match) return null;
  return { mimeType: match[1], data: match[2] };
}

function parseAudioDataUrl(dataUrl: string): { mimeType: string; data: string } | null {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const match = dataUrl.match(/^data:((?:audio|video)\/[a-zA-Z0-9.+_-]+)(?:;[^,]*)?;base64,(.+)$/);
  if (!match) return null;
  let mimeType = match[1].toLowerCase();
  if (mimeType === 'video/webm') mimeType = 'audio/webm';
  if (mimeType === 'video/mp4') mimeType = 'audio/mp4';
  if (!mimeType.startsWith('audio/')) return null;
  return { mimeType, data: match[2] };
}

const app = express();
app.use(express.json({ limit: '16mb' }));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

app.get('/api/gemini/status', (_req, res) => {
  const configured = Boolean(getGeminiClient());
  res.json({ configured });
});

app.post('/api/wine-photo/search', async (req, res) => {
  try {
    const body = req.body ?? {};
    const nom = typeof body.nom === 'string' ? body.nom.trim() : '';
    const producteur = typeof body.producteur === 'string' ? body.producteur.trim() : '';
    if (!nom && !producteur) {
      res.status(400).json({ error: 'Renseignez au moins le nom du vin ou le domaine.' });
      return;
    }
    const millesime =
      typeof body.millesime === 'number' && Number.isFinite(body.millesime)
        ? Math.round(body.millesime)
        : null;
    const limit = typeof body.limit === 'number' ? Math.max(1, Math.min(12, Math.round(body.limit))) : 6;
    const searchPromise = searchRealBottlePhotos(
      {
        nom: nom || producteur,
        producteur,
        millesime,
        appellation: typeof body.appellation === 'string' ? body.appellation.trim() : '',
        region: typeof body.region === 'string' ? body.region.trim() : '',
        couleur: typeof body.couleur === 'string' ? body.couleur.trim() : '',
      },
      limit
    );
    const timeoutPromise = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('Délai de recherche de photo dépassé.')), 7500)
    );
    const candidates = await Promise.race([searchPromise, timeoutPromise]);
    res.json({ candidates });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erreur lors de la recherche de photo.';
    res.status(502).json({ error: msg });
  }
});

app.post('/api/wine-photo/download', async (req, res) => {
  try {
    const body = req.body ?? {};
    const imageUrl = typeof body.imageUrl === 'string' ? body.imageUrl.trim() : '';
    const fallbackUrl = typeof body.fallbackUrl === 'string' ? body.fallbackUrl.trim() : '';
    if (!imageUrl && !fallbackUrl) {
      res.status(400).json({ error: 'URL d’image manquante.' });
      return;
    }

    if (imageUrl) {
      try {
        const downloaded = await downloadSafeImageAsDataUrl(imageUrl);
        res.json({ dataUrl: downloaded.dataUrl, domain: downloaded.domain });
        return;
      } catch {
        // Fallback to verified thumbnail URL below if provided
      }
    }

    if (fallbackUrl) {
      const downloaded = await downloadSafeImageAsDataUrl(fallbackUrl);
      res.json({ dataUrl: downloaded.dataUrl, domain: downloaded.domain });
      return;
    }

    res.status(502).json({ error: 'Impossible de télécharger cette image.' });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Téléchargement impossible.';
    res.status(400).json({ error: msg });
  }
});

app.post('/api/wine-photo/auto-fetch', async (req, res) => {
  try {
    const body = req.body ?? {};
    const wines = Array.isArray(body.wines) ? body.wines.slice(0, 6) : [];
    if (wines.length === 0) {
      res.status(400).json({ error: 'Aucun vin fourni.' });
      return;
    }

    const tasks = wines.map(async (raw: Record<string, unknown>) => {
      const idVin = typeof raw?.idVin === 'string' ? raw.idVin.trim() : '';
      const nom = typeof raw?.nom === 'string' ? raw.nom.trim() : '';
      const producteur = typeof raw?.producteur === 'string' ? raw.producteur.trim() : '';
      if (!idVin || (!nom && !producteur)) return null;
      const millesime =
        typeof raw?.millesime === 'number' && Number.isFinite(raw.millesime)
          ? Math.round(raw.millesime)
          : null;

      try {
        const hit = await autoFetchBestRealBottlePhoto({
          idVin,
          nom: nom || producteur,
          producteur,
          millesime,
          appellation: typeof raw?.appellation === 'string' ? raw.appellation.trim() : '',
          region: typeof raw?.region === 'string' ? raw.region.trim() : '',
          couleur: typeof raw?.couleur === 'string' ? raw.couleur.trim() : '',
        });
        return hit ? { idVin, ...hit } : null;
      } catch {
        return null;
      }
    });

    const settled = await Promise.allSettled(tasks);
    const results: Array<{
      idVin: string;
      dataUrl: string;
      sourceDomain: string;
      sourceTitle: string;
      sourceUrl: string;
    }> = [];
    for (const item of settled) {
      if (item.status === 'fulfilled' && item.value) {
        results.push(item.value);
      }
    }

    res.json({ results });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erreur lors de la récupération automatique.';
    res.status(502).json({ error: msg });
  }
});

app.post('/api/wine-price/search', async (req, res) => {
  try {
    const body = req.body ?? {};
    const idVin = typeof body.idVin === 'string' && body.idVin.trim() ? body.idVin.trim() : 'wine';
    const nom = typeof body.nom === 'string' ? body.nom.trim() : '';
    const producteur = typeof body.producteur === 'string' ? body.producteur.trim() : '';
    if (!nom && !producteur) {
      res.status(400).json({ error: 'Renseignez au moins le nom du vin ou le domaine.' });
      return;
    }
    const millesime =
      typeof body.millesime === 'number' && Number.isFinite(body.millesime)
        ? Math.round(body.millesime)
        : null;

    const result = await findWineMarketPrice({
      idVin,
      nom: nom || producteur,
      producteur,
      millesime,
      couleur: typeof body.couleur === 'string' ? body.couleur.trim() : '',
      appellation: typeof body.appellation === 'string' ? body.appellation.trim() : '',
      region: typeof body.region === 'string' ? body.region.trim() : '',
      formatBouteille: typeof body.formatBouteille === 'string' ? body.formatBouteille.trim() : '',
    });

    res.json({ result });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erreur lors de la recherche du prix actuel.';
    res.status(502).json({ error: msg });
  }
});

app.post('/api/wine-price/auto-fetch', async (req, res) => {
  try {
    const body = req.body ?? {};
    const wines = Array.isArray(body.wines) ? body.wines.slice(0, 4) : [];
    if (wines.length === 0) {
      res.status(400).json({ error: 'Aucun vin fourni.' });
      return;
    }

    const tasks = wines.map(async (raw: Record<string, unknown>) => {
      const idVin = typeof raw?.idVin === 'string' ? raw.idVin.trim() : '';
      const nom = typeof raw?.nom === 'string' ? raw.nom.trim() : '';
      const producteur = typeof raw?.producteur === 'string' ? raw.producteur.trim() : '';
      if (!idVin || (!nom && !producteur)) return null;
      const millesime =
        typeof raw?.millesime === 'number' && Number.isFinite(raw.millesime)
          ? Math.round(raw.millesime)
          : null;

      try {
        return await findWineMarketPrice({
          idVin,
          nom: nom || producteur,
          producteur,
          millesime,
          couleur: typeof raw?.couleur === 'string' ? raw.couleur.trim() : '',
          appellation: typeof raw?.appellation === 'string' ? raw.appellation.trim() : '',
          region: typeof raw?.region === 'string' ? raw.region.trim() : '',
          formatBouteille: typeof raw?.formatBouteille === 'string' ? raw.formatBouteille.trim() : '',
        });
      } catch {
        return null;
      }
    });

    const settled = await Promise.allSettled(tasks);
    const results: WinePriceEstimateResult[] = [];
    for (const item of settled) {
      if (item.status === 'fulfilled' && item.value) {
        results.push(item.value);
      }
    }

    res.json({ results });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erreur lors de l’actualisation des estimations.';
    res.status(502).json({ error: msg });
  }
});

app.post('/api/gemini/enrich', async (req, res) => {
  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      error:
        'Le service Gemini n’est pas configuré sur le serveur. Ajoutez GEMINI_API_KEY dans les paramètres Secrets.',
    });
    return;
  }

  try {
    const body = req.body ?? {};
    const query = typeof body.query === 'string' ? body.query.trim() : '';
    const imageDataUrl = typeof body.imageDataUrl === 'string' ? body.imageDataUrl : '';
    const existingWine = body.existingWine && typeof body.existingWine === 'object' ? body.existingWine : null;

    if (!query && !imageDataUrl && !existingWine) {
      res.status(400).json({ error: 'Saisissez un nom de vin ou ajoutez une photo d’étiquette.' });
      return;
    }

    const parts: Array<
      | { type: 'image'; mime_type: string; data: string }
      | { type: 'text'; text: string }
    > = [];

    const parsedImage = parseDataUrl(imageDataUrl);
    if (parsedImage) {
      parts.push({
        type: 'image',
        mime_type: parsedImage.mimeType,
        data: parsedImage.data,
      });
    }

    const contextLines: string[] = [];
    if (query) contextLines.push(`Requête utilisateur : ${query}`);
    if (existingWine) {
      contextLines.push(`Fiche existante à vérifier/compléter : ${JSON.stringify(existingWine)}`);
    }
    if (parsedImage) {
      contextLines.push('Analyse également l’étiquette photographiée pour identifier domaine, cuvée, millésime, appellation et degré d’alcool.');
    }

    parts.push({
      type: 'text',
      text: `${contextLines.join('\n')}\n\nRenvoie une fiche œnologique complète et réaliste en français.`,
    });

    const { value: interaction, model: modelUsed } = await runGeminiWithFallback((model) =>
      ai.interactions.create({
        model,
        system_instruction:
          'Tu es un maître sommelier français rigoureux. Tu enrichis des fiches de vins à partir d’un nom, de métadonnées existantes ou d’une photo d’étiquette. Si une donnée est incertaine, indique-le sobrement dans estimation_note. Utilise exclusivement le français.',
        input: parts,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              producer: { type: 'string', description: 'Producteur / Château / Domaine' },
              cuvee: { type: 'string', description: 'Nom de la cuvée ou du vin' },
              appellation: { type: 'string', description: 'AOC / AOP / IGP' },
              region: { type: 'string', description: 'Région viticole (ex: Bordeaux, Bourgogne, Rhône)' },
              country: { type: 'string', description: 'Pays d’origine (ex: France)' },
              color: {
                type: 'string',
                enum: ['Rouge', 'Blanc', 'Rosé', 'Effervescent', 'Liquoreux'],
              },
              vintage: {
                type: ['integer', 'null'],
                description: 'Millésime à 4 chiffres ou null si non millésimé',
              },
              grapes: { type: 'string', description: 'Cépages principaux séparés par des virgules' },
              alcohol: { type: 'string', description: 'Degré d’alcool estimé (ex: 13,5)' },
              drink_window: { type: 'string', description: 'Fenêtre d’apogée (ex: 2025 - 2034)' },
              serving_temp: { type: 'string', description: 'Température de service (ex: 16-17°C)' },
              decanting_advice: { type: 'string', description: 'Conseil de carafage / ouverture' },
              style_notes: { type: 'string', description: 'Profil aromatique et style en 1-2 phrases' },
              food_pairings: {
                type: 'array',
                items: { type: 'string' },
                description: '3 à 5 idées d’accords mets-vins',
              },
              estimation_note: {
                type: 'string',
                description: 'Précision sur le niveau de certitude ou fourchette de prix estimée',
              },
            },
            required: [
              'producer',
              'cuvee',
              'appellation',
              'region',
              'country',
              'color',
              'vintage',
              'grapes',
              'alcohol',
              'drink_window',
              'serving_temp',
              'decanting_advice',
              'style_notes',
              'food_pairings',
              'estimation_note',
            ],
          },
        },
      }, { maxRetries: 0 })
    );

    const jsonText = interaction.output_text?.trim();
    if (!jsonText) {
      res.status(502).json({ error: 'Réponse vide du service Gemini.' });
      return;
    }

    const parsed = JSON.parse(jsonText);
    res.json({ result: parsed, modelUsed });
  } catch (err) {
    respondGeminiError(res, err);
  }
});

app.post('/api/gemini/enrich-batch', async (req, res) => {
  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      error:
        'Le service Gemini n’est pas configuré sur le serveur. Ajoutez GEMINI_API_KEY dans les paramètres Secrets.',
    });
    return;
  }

  try {
    const body = req.body ?? {};
    const wines = Array.isArray(body.wines) ? body.wines.slice(0, 20) : [];

    if (wines.length === 0) {
      res.status(400).json({ error: 'Aucun vin à enrichir.' });
      return;
    }

    const allowedIds = new Set(
      wines.map((w: { idVin?: string }) => String(w.idVin ?? '')).filter(Boolean)
    );

    const compactWines = wines.map((w: Record<string, unknown>) => ({
      idVin: String(w.idVin ?? ''),
      nom: String(w.nom ?? ''),
      producteur: String(w.producteur ?? ''),
      millesime: w.millesime ?? null,
      couleur: String(w.couleur ?? ''),
      appellation: String(w.appellation ?? ''),
      region: String(w.region ?? ''),
      pays: String(w.pays ?? ''),
      cepages: String(w.cepages ?? ''),
      cuvee: String(w.cuvee ?? ''),
      formatBouteille: String(w.formatBouteille ?? ''),
      degreAlcool: w.degreAlcool ?? null,
      apogee: String(w.apogee ?? ''),
      tempService: String(w.tempService ?? ''),
      estimation: w.estimation ?? null,
    }));

    const { value: interaction, model: modelUsed } = await runGeminiWithFallback((model) =>
      ai.interactions.create({
        model,
        system_instruction:
          'Tu es un maître sommelier français rigoureux. Tu reçois une liste de vins issus d’un export Excel/PLOC souvent incomplet (certains accents peuvent être altérés). Pour CHAQUE vin fourni, renvoie une fiche œnologique complète, exacte et réaliste en français en conservant EXACTEMENT son idVin. Si un vin est peu connu, appuie-toi sur son appellation/région/producteur pour estimer prudemment cépages, apogée, température de service et prix moyen, et précise-le sobrement dans estimation_note.',
        input: [
          {
            type: 'text',
            text: `Vins à enrichir (${compactWines.length}) :\n${JSON.stringify(compactWines)}\n\nRenvoie un tableau JSON contenant exactement une entrée par idVin fourni.`,
          },
        ],
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                idVin: { type: 'string', description: 'Exactement l’idVin fourni en entrée' },
                producer: { type: 'string', description: 'Producteur / Château / Domaine' },
                cuvee: { type: 'string', description: 'Nom de la cuvée ou du vin' },
                appellation: { type: 'string', description: 'AOC / AOP / IGP' },
                region: { type: 'string', description: 'Région viticole' },
                country: { type: 'string', description: 'Pays d’origine' },
                color: {
                  type: 'string',
                  enum: ['Rouge', 'Blanc', 'Rosé', 'Effervescent', 'Liquoreux'],
                },
                vintage: { type: ['integer', 'null'] },
                grapes: { type: 'string', description: 'Cépages principaux séparés par des virgules' },
                alcohol: { type: 'string', description: 'Degré d’alcool (format français, ex: 13,5)' },
                drink_window: { type: 'string', description: 'Fenêtre d’apogée (ex: 2025 - 2034)' },
                serving_temp: { type: 'string', description: 'Température de service (ex: 16-17°C)' },
                estimated_price_eur: {
                  type: ['number', 'null'],
                  description: 'Estimation prix bouteille 75cl en euros (nombre entier) ou null',
                },
                decanting_advice: { type: 'string', description: 'Conseil d’ouverture / carafage' },
                style_notes: { type: 'string', description: 'Notes de dégustation concises (1-2 phrases)' },
                food_pairings: {
                  type: 'array',
                  items: { type: 'string' },
                  description: '3 accords mets-vins',
                },
                estimation_note: { type: 'string', description: 'Niveau de certitude / précision brève' },
              },
              required: [
                'idVin',
                'producer',
                'cuvee',
                'appellation',
                'region',
                'country',
                'color',
                'vintage',
                'grapes',
                'alcohol',
                'drink_window',
                'serving_temp',
                'estimated_price_eur',
                'decanting_advice',
                'style_notes',
                'food_pairings',
                'estimation_note',
              ],
            },
          },
        },
      }, { maxRetries: 0 })
    );

    const jsonText = interaction.output_text?.trim();
    if (!jsonText) {
      res.status(502).json({ error: 'Réponse vide du service Gemini.' });
      return;
    }

    const parsed = JSON.parse(jsonText);
    const items = Array.isArray(parsed)
      ? parsed.filter((item: { idVin?: string }) => allowedIds.has(String(item?.idVin ?? '')))
      : [];

    res.json({ results: items, modelUsed });
  } catch (err) {
    respondGeminiError(res, err);
  }
});

app.post('/api/gemini/sommelier', async (req, res) => {
  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      error:
        'Le service Gemini n’est pas configuré sur le serveur. Ajoutez GEMINI_API_KEY dans les paramètres Secrets.',
    });
    return;
  }

  try {
    const body = req.body ?? {};
    const dishText = typeof body.dishText === 'string' ? body.dishText.trim() : '';
    const imageDataUrl = typeof body.imageDataUrl === 'string' ? body.imageDataUrl : '';
    const mode = body.mode === 'ready' ? 'ready' : 'all';
    const occasion =
      body.occasion === 'daily' || body.occasion === 'family' || body.occasion === 'grand'
        ? body.occasion
        : 'family';
    const inventory = Array.isArray(body.inventory) ? body.inventory : [];

    if (!dishText && !imageDataUrl) {
      res.status(400).json({ error: 'Décrivez un plat/menu ou importez une photo du menu.' });
      return;
    }

    if (inventory.length === 0) {
      res.status(400).json({
        error:
          mode === 'ready'
            ? 'Aucune bouteille prête à boire disponible en stock. Passez en mode « Tout mon stock en cave ».'
            : 'Votre cave ne contient aucune bouteille en stock.',
      });
      return;
    }

    const occasionLabels: Record<string, string> = {
      daily: 'Repas quotidien (privilégier les bouteilles accessibles et prêtes à boire)',
      family: 'Repas de famille convivial',
      grand: 'Grande occasion (privilégier les plus belles cuvées et grands millésimes)',
    };

    const allowedIds = new Set(
      inventory.map((item: { idVin?: string }) => String(item.idVin ?? '')).filter(Boolean)
    );

    const parts: Array<
      | { type: 'image'; mime_type: string; data: string }
      | { type: 'text'; text: string }
    > = [];

    const parsedImage = parseDataUrl(imageDataUrl);
    if (parsedImage) {
      parts.push({
        type: 'image',
        mime_type: parsedImage.mimeType,
        data: parsedImage.data,
      });
    }

    parts.push({
      type: 'text',
      text: [
        dishText ? `Plat / menu demandé : ${dishText}` : 'Analyse le menu présent sur la photo.',
        `Occasion : ${occasionLabels[occasion]}`,
        `Périmètre : ${mode === 'ready' ? 'Uniquement les bouteilles prêtes à boire / à apogée' : 'Tout le stock disponible en cave'}`,
        '',
        'INVENTAIRE RÉEL DISPONIBLE (Stock > 0) — Choisis EXCLUSIVEMENT parmi ces IdVin :',
        JSON.stringify(inventory),
        '',
        'Propose entre 1 et 3 accords tirés EXCLUSIVEMENT de cet inventaire réel.',
      ].join('\n'),
    });

    const { value: interaction, model: modelUsed } = await runGeminiWithFallback((model) =>
      ai.interactions.create({
        model,
        system_instruction:
          'Tu es un chef sommelier français. Règle absolue : tu ne dois JAMAIS inventer un vin ni proposer une référence absente de la liste JSON fournie. Chaque accord doit utiliser exactement un idVin présent dans la liste. Réponds en français précis, chaleureux et direct.',
        input: parts,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              dish_summary: {
                type: 'string',
                description: 'Résumé bref des saveurs et textures du plat ou du menu',
              },
              pairings: {
                type: 'array',
                minItems: 1,
                maxItems: 3,
                items: {
                  type: 'object',
                  properties: {
                    idVin: { type: 'string', description: 'Exactement l’IdVin issu de l’inventaire fourni' },
                    nom: { type: 'string', description: 'Nom du vin' },
                    millesime: { type: ['integer', 'null'] },
                    match_level: {
                      type: 'string',
                      enum: ['Accord parfait', 'Bel accord', 'Option audacieuse'],
                    },
                    reason: {
                      type: 'string',
                      description: 'Justification gastronomique concise de l’accord (2-3 phrases)',
                    },
                    serving_temp: { type: 'string', description: 'Température de service recommandée' },
                    decanting_advice: { type: 'string', description: 'Conseil d’ouverture ou carafage' },
                    tip: { type: 'string', description: 'Astuce de service ou de verrerie' },
                  },
                  required: [
                    'idVin',
                    'nom',
                    'millesime',
                    'match_level',
                    'reason',
                    'serving_temp',
                    'decanting_advice',
                    'tip',
                  ],
                },
              },
              general_note: {
                type: 'string',
                description: 'Note générale du sommelier sur la progression ou l’ordre de service',
              },
            },
            required: ['dish_summary', 'pairings', 'general_note'],
          },
        },
      }, { maxRetries: 0 })
    );

    const jsonText = interaction.output_text?.trim();
    if (!jsonText) {
      res.status(502).json({ error: 'Réponse vide du service Gemini.' });
      return;
    }

    const parsed = JSON.parse(jsonText);
    // Enforce strict real-stock constraint server-side
    const verifiedPairings = Array.isArray(parsed.pairings)
      ? parsed.pairings.filter((p: { idVin?: string }) => allowedIds.has(String(p.idVin ?? '')))
      : [];

    if (verifiedPairings.length === 0) {
      res.status(422).json({
        error:
          'Le sommelier n’a pas trouvé d’accord vérifiable dans votre stock actuel. Essayez en mode « Tout mon stock en cave ».',
      });
      return;
    }

    res.json({
      result: {
        ...parsed,
        pairings: verifiedPairings,
      },
      modelUsed,
    });
  } catch (err) {
    respondGeminiError(res, err);
  }
});

app.post('/api/gemini/transcribe', async (req, res) => {
  const audioClient = getAudioGeminiClient();
  if (!audioClient) {
    res.status(503).json({
      error:
        'Le service Gemini n’est pas configuré sur le serveur. Ajoutez GEMINI_API_KEY dans les paramètres Secrets.',
    });
    return;
  }

  try {
    const body = req.body ?? {};
    const audioDataUrl = typeof body.audioDataUrl === 'string' ? body.audioDataUrl : '';
    const parsedAudio = parseAudioDataUrl(audioDataUrl);
    if (!parsedAudio || !parsedAudio.data) {
      res.status(400).json({ error: 'Enregistrement audio manquant ou invalide.' });
      return;
    }

    const rawHints = Array.isArray(body.cellarHints) ? body.cellarHints : [];
    const seenHints = new Set<string>();
    const cellarHints: string[] = [];
    for (const item of rawHints) {
      if (typeof item !== 'string') continue;
      const cleaned = item
        .replace(/[\u0000-\u001F\u007F]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 60);
      if (!cleaned) continue;
      const key = cleaned.toLowerCase();
      if (seenHints.has(key)) continue;
      seenHints.add(key);
      cellarHints.push(cleaned);
      if (cellarHints.length >= 80) break;
    }

    const glossaryContext =
      cellarHints.length > 0
        ? `\nVocabulaire probable de la cave de l’utilisateur (à utiliser uniquement pour mieux orthographier un nom réellement prononcé, sans jamais inventer un mot absent de l’audio) : ${cellarHints.join(', ')}.`
        : '';

    const interaction = await audioClient.interactions.create(
      {
        model: 'gemini-3.5-transcribe',
        input: [
          {
            type: 'audio',
            mime_type: parsedAudio.mimeType,
            data: parsedAudio.data,
          },
          {
            type: 'text',
            text: `Transcris exactement en français cette commande vocale concernant l’ajout ou le retrait / la suppression de bouteilles de vin (verbe d’action, quantité, nom du vin, château ou domaine, cuvée, millésime, casier éventuel). Préserve les quantités exprimées en lettres ou en caisses/douzaines. Renvoie uniquement la transcription, sans commentaire.${glossaryContext}`,
          },
        ],
        store: false,
      },
      { maxRetries: 0 }
    );

    let transcript = interaction.output_text?.trim() ?? '';
    const maybeOutputs = (interaction as unknown as { outputs?: unknown }).outputs;
    if (!transcript && Array.isArray(maybeOutputs)) {
      const parts: string[] = [];
      for (const rawOut of maybeOutputs) {
        if (!rawOut || typeof rawOut !== 'object') continue;
        const out = rawOut as { text?: unknown; content?: unknown };
        if (typeof out.text === 'string' && out.text.trim()) {
          parts.push(out.text.trim());
        } else if (Array.isArray(out.content)) {
          for (const rawC of out.content) {
            if (rawC && typeof rawC === 'object') {
              const c = rawC as { text?: unknown };
              if (typeof c.text === 'string' && c.text.trim()) parts.push(c.text.trim());
            }
          }
        }
      }
      transcript = parts.join(' ').trim();
    }
    if (!transcript) {
      res.status(502).json({ error: 'Aucune parole détectée dans l’enregistrement.' });
      return;
    }

    res.json({ transcript });
  } catch (err) {
    respondGeminiError(res, Object.assign(err instanceof Error ? err : new Error(String(err)), { geminiModel: 'gemini-3.5-transcribe' }));
  }
});

app.post('/api/gemini/voice-parse', async (req, res) => {
  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      error:
        'Le service Gemini n’est pas configuré sur le serveur. Ajoutez GEMINI_API_KEY dans les paramètres Secrets.',
    });
    return;
  }

  try {
    const body = req.body ?? {};
    const transcript = typeof body.transcript === 'string' ? body.transcript.trim() : '';
    const availableZones = Array.isArray(body.availableZones)
      ? body.availableZones.filter((z: unknown): z is string => typeof z === 'string' && z.trim().length > 0).slice(0, 30)
      : [];

    if (!transcript) {
      res.status(400).json({ error: 'Dictez ou saisissez une commande vocale avant d’analyser.' });
      return;
    }

    const zoneHintText =
      availableZones.length > 0
        ? `Casiers existants dans la cave : ${availableZones.join(', ')}. Si l’utilisateur mentionne un casier proche, renvoie son nom exact dans zone_hint, sinon "".`
        : 'Si un casier est mentionné, indique-le dans zone_hint, sinon "".';

    const { value: interaction, model: modelUsed } = await runGeminiWithFallback(
      (model) =>
        ai.interactions.create(
          {
            model,
            system_instruction:
              'Tu es un maître sommelier français et assistant de gestion de cave. Tu analyses une commande vocale dictée en français (souvent sans accents ou avec fautes de reconnaissance vocale, ex: "ajoutes 6 bouteilles de chateau chasse spleen 2025", "j’ai acheté six château margaux", "j’ai pris une caisse de 6 pomerol", "on a fini deux margaux"). Tu détermines action="remove" si l’utilisateur veut supprimer, retirer, sortir, boire, finir, terminer, vider, ouvrir, déguster ou consommer des bouteilles, et action="add" pour ajouter, acheter, prendre, commander, recevoir, ramener, récupérer, placer ou stocker. Tu extrais la quantité totale exacte en nombre de bouteilles (une paire=2, une demi-douzaine/demi-caisse/caisse/carton sans précision=6, une douzaine=12, "2 caisses de 6"=12, "cis"=6), le nom normalisé du vin avec accents corrects, le format éventuel, le casier mentionné, ET tu génères la fiche œnologique du vin en français. Pour un millésime très récent (ex: 2024, 2025) ou en primeur, appuie-toi sur les caractéristiques du domaine et de l’appellation et précise-le sobrement dans estimation_note.',
            input: [
              {
                type: 'text',
                text: `Commande vocale : "${transcript}"\n${zoneHintText}\n\nExtrais l’intention (add ou remove), la quantité, le vin et remplis automatiquement toutes les informations du vin en français.`,
              },
            ],
            store: false,
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: {
                type: 'object',
                properties: {
                  action: {
                    type: 'string',
                    enum: ['add', 'remove'],
                    description: 'remove pour supprimer/sortir/boire des bouteilles, sinon add',
                  },
                  quantity: {
                    type: 'integer',
                    description: 'Nombre de bouteilles concernées (par défaut 1 si non précisé)',
                  },
                  wine_query: {
                    type: 'string',
                    description: 'Nom complet propre et accentué du vin (ex: Château Chasse-Spleen)',
                  },
                  zone_hint: {
                    type: 'string',
                    description: 'Nom du casier mentionné si présent, sinon chaîne vide',
                  },
                  bottle_format: {
                    type: 'string',
                    description: 'Format de bouteille (ex: 75 cl, 150 cl, 37,5 cl)',
                  },
                  wine_info: {
                    type: 'object',
                    properties: {
                      producer: { type: 'string', description: 'Producteur / Château / Domaine' },
                      cuvee: { type: 'string', description: 'Cuvée ou nom spécifique du vin' },
                      appellation: { type: 'string', description: 'AOC / AOP / IGP' },
                      region: { type: 'string', description: 'Région viticole' },
                      country: { type: 'string', description: 'Pays d’origine (ex: France)' },
                      color: {
                        type: 'string',
                        enum: ['Rouge', 'Blanc', 'Rosé', 'Effervescent', 'Liquoreux'],
                      },
                      vintage: {
                        type: ['integer', 'null'],
                        description: 'Millésime à 4 chiffres ou null si non millésimé',
                      },
                      grapes: { type: 'string', description: 'Cépages principaux séparés par des virgules' },
                      alcohol: { type: 'string', description: 'Degré d’alcool estimé (ex: 13,5)' },
                      drink_window: { type: 'string', description: 'Fenêtre d’apogée (ex: 2029 - 2040)' },
                      serving_temp: { type: 'string', description: 'Température de service (ex: 16-17°C)' },
                      estimated_price_eur: {
                        type: ['number', 'null'],
                        description: 'Prix moyen estimé par bouteille 75cl en euros ou null',
                      },
                      decanting_advice: { type: 'string', description: 'Conseil d’ouverture / carafage' },
                      style_notes: { type: 'string', description: 'Profil aromatique et style en 1-2 phrases' },
                      food_pairings: {
                        type: 'array',
                        items: { type: 'string' },
                        description: '3 à 4 accords mets-vins',
                      },
                      estimation_note: {
                        type: 'string',
                        description: 'Précision sur le millésime ou le niveau de certitude',
                      },
                    },
                    required: [
                      'producer',
                      'cuvee',
                      'appellation',
                      'region',
                      'country',
                      'color',
                      'vintage',
                      'grapes',
                      'alcohol',
                      'drink_window',
                      'serving_temp',
                      'estimated_price_eur',
                      'decanting_advice',
                      'style_notes',
                      'food_pairings',
                      'estimation_note',
                    ],
                  },
                },
                required: ['action', 'quantity', 'wine_query', 'zone_hint', 'bottle_format', 'wine_info'],
              },
            },
          },
          { maxRetries: 0 }
        ),
      VOICE_MODEL_CHAIN
    );

    const jsonText = interaction.output_text?.trim();
    if (!jsonText) {
      res.status(502).json({ error: 'Réponse vide du service Gemini.' });
      return;
    }

    const parsed = JSON.parse(jsonText);
    res.json({ result: parsed, modelUsed });
  } catch (err) {
    respondGeminiError(res, err);
  }
});

function mountStaticDist(distDir: string) {
  app.use(
    '/assets',
    express.static(path.join(distDir, 'assets'), {
      maxAge: '365d',
      immutable: true,
    })
  );
  app.use(
    '/src/assets',
    express.static(path.join(distDir, 'src/assets'), {
      maxAge: '30d',
    })
  );
  app.use(
    express.static(distDir, {
      maxAge: '1h',
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('.html')) {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    })
  );
  app.get('*', (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

async function startServer() {
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      mountStaticDist(distDir);
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`GusdarkCellar server listening on http://localhost:${PORT}`);
  });
}

if (!process.env.VERCEL) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
} else {
  const distDir = path.resolve(__dirname, 'dist');
  if (fs.existsSync(distDir)) {
    mountStaticDist(distDir);
  }
}

export default app;
