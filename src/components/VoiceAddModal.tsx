import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  X,
  Mic,
  Square,
  Sparkles,
  Loader2,
  Check,
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Wand2,
  MapPin,
  ImagePlus,
  Minus,
  Plus,
} from 'lucide-react';
import type {
  CellarSlot,
  CellarZone,
  GeminiVoiceParseResult,
  Wine,
  WineColor,
} from '../types/cellar';
import {
  findBestZoneForGroupedSlots,
  findDuplicateWine,
  findGroupedFreeSlots,
  type GroupedSlotsResult,
  type SlotCoord,
} from '../utils/cellarActions';
import { parseFrenchNumber } from '../utils/plocParser';
import { WINE_COLORS } from '../utils/wineTheme';
import { formatShortVintage, RACK_CAPSULE_STYLES } from '../utils/winePhoto';
import { parseVoiceCommandText, matchZoneFromHint, matchWinesForVoiceCommand, type WineMatchCandidate } from '../utils/voiceCommandParser';
import { parseVoiceWineCommand, transcribeVoiceAudio } from '../utils/geminiClient';
import { autoFetchRealBottlePhotos } from '../utils/photoClient';
import { WineBottleThumb } from './WineBottleThumb';
import { RealPhotoPickerModal } from './RealPhotoPickerModal';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike {
  error?: string;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

type VoiceStep = 'listen' | 'placement' | 'review' | 'remove-select';

interface DraftWineForm {
  nom: string;
  producteur: string;
  cuvee: string;
  couleur: WineColor;
  millesime: string;
  pays: string;
  region: string;
  appellation: string;
  cepages: string;
  formatBouteille: string;
  degreAlcool: string;
  apogee: string;
  tempService: string;
  estimation: string;
  commentaires: string;
  aiDecantingAdvice: string;
  aiStyleNotes: string;
  aiFoodPairings: string[];
  aiEstimationNote: string;
  photoUrl: string;
  photoSource?: 'manual' | 'web' | 'studio';
  photoSourceDomain?: string;
}

const EMPTY_DRAFT: DraftWineForm = {
  nom: '',
  producteur: '',
  cuvee: '',
  couleur: 'Rouge',
  millesime: '',
  pays: 'France',
  region: '',
  appellation: '',
  cepages: '',
  formatBouteille: '75 cl',
  degreAlcool: '',
  apogee: '',
  tempService: '',
  estimation: '',
  commentaires: '',
  aiDecantingAdvice: '',
  aiStyleNotes: '',
  aiFoodPairings: [],
  aiEstimationNote: '',
  photoUrl: '',
};

interface VoiceAddModalProps {
  open: boolean;
  zones: CellarZone[];
  slots: CellarSlot[];
  winesById: Map<string, Wine>;
  defaultZoneName: string;
  onClose: () => void;
  onConfirmSave: (wine: Wine, selectedSlots: SlotCoord[], existingWineId?: string) => void;
  onRequestConsume: (params: {
    wine: Wine;
    quantity: number;
    preferredZoneName?: string;
    transcript: string;
  }) => void;
}

function slotKey(s: SlotCoord): string {
  return `${s.zoneName}::${s.ligne}::${s.colonne}`;
}

function buildQuickTitle(raw: string): string {
  return raw
    .trim()
    .split(/\s+/)
    .map((word) => {
      if (!word) return word;
      if (/^(de|du|des|la|le|les|et|en|au|aux|sur)$/i.test(word)) return word.toLowerCase();
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(' ');
}

export function VoiceAddModal({
  open,
  zones,
  slots,
  winesById,
  defaultZoneName,
  onClose,
  onConfirmSave,
  onRequestConsume,
}: VoiceAddModalProps) {
  const [step, setStep] = useState<VoiceStep>('listen');
  const [transcript, setTranscript] = useState('');
  const [interimTranscript, setInterimTranscript] = useState('');
  const [listeningMode, setListeningMode] = useState<'idle' | 'speech' | 'recorder' | 'transcribing'>('idle');
  const [micNotice, setMicNotice] = useState('');

  // Parsed command & placement state
  const [quantity, setQuantity] = useState(1);
  const [activeZoneName, setActiveZoneName] = useState(defaultZoneName || zones[0]?.nom || '');
  const [selectedSlots, setSelectedSlots] = useState<SlotCoord[]>([]);

  // Voice consume / remove disambiguation state
  const [removeCandidates, setRemoveCandidates] = useState<WineMatchCandidate[]>([]);
  const [removeOutOfStock, setRemoveOutOfStock] = useState<Wine | null>(null);
  const [removeZoneHint, setRemoveZoneHint] = useState('');
  const [removeRequestedQty, setRemoveRequestedQty] = useState(1);
  const [removeAllFlag, setRemoveAllFlag] = useState(false);
  const [removeFilterText, setRemoveFilterText] = useState('');

  // AI enrichment state
  const [aiLoading, setAiLoading] = useState(false);
  const [aiReady, setAiReady] = useState(false);
  const [aiError, setAiError] = useState('');
  const [photoLoading, setPhotoLoading] = useState(false);
  const [photoPickerOpen, setPhotoPickerOpen] = useState(false);
  const [draft, setDraft] = useState<DraftWineForm>(EMPTY_DRAFT);
  const [mergeWithExisting, setMergeWithExisting] = useState(true);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const aiRequestIdRef = useRef(0);
  const userEditedQuantityRef = useRef(false);
  const userChangedSlotsRef = useRef(false);

  const winesList = useMemo(() => Array.from(winesById.values()), [winesById]);

  const duplicateWine = useMemo(() => {
    if (step !== 'review' || !draft.nom.trim()) return null;
    const mill = draft.millesime.trim()
      ? Math.round(parseFrenchNumber(draft.millesime) ?? 0) || null
      : null;
    return findDuplicateWine(winesList, {
      idVin: '',
      nom: draft.nom,
      millesime: mill,
      couleur: draft.couleur,
      formatBouteille: draft.formatBouteille || '75 cl',
    });
  }, [step, draft.nom, draft.millesime, draft.couleur, draft.formatBouteille, winesList]);

  const stopAudioCapture = useCallback(() => {
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onresult = null;
        recognitionRef.current.onerror = null;
        recognitionRef.current.onend = null;
        recognitionRef.current.abort();
      } catch {
        // ignore
      }
      recognitionRef.current = null;
    }
    if (recorderRef.current) {
      try {
        if (recorderRef.current.state !== 'inactive') {
          recorderRef.current.stop();
        }
      } catch {
        // ignore
      }
      recorderRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }
    setListeningMode('idle');
    setInterimTranscript('');
  }, []);

  // Occupied map across all zones
  const occupiedSlotsMap = useMemo(() => {
    const map = new Map<string, CellarSlot>();
    for (const s of slots) {
      map.set(`${s.zoneName}::${s.ligne}::${s.colonne}`, s);
    }
    return map;
  }, [slots]);

  // Occupied slot keys set
  const occupiedKeysSet = useMemo(() => new Set(occupiedSlotsMap.keys()), [occupiedSlotsMap]);

  // Free slot counts & best grouped placement preview per zone for current quantity
  const zoneFreeCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const z of zones) {
      let occupied = 0;
      for (let l = 1; l <= z.lignes; l++) {
        for (let c = 1; c <= z.colonnes; c++) {
          if (occupiedSlotsMap.has(`${z.nom}::${l}::${c}`)) occupied++;
        }
      }
      map.set(z.nom, Math.max(0, z.lignes * z.colonnes - occupied));
    }
    return map;
  }, [zones, occupiedSlotsMap]);

  const zoneGroupings = useMemo(() => {
    const map = new Map<string, GroupedSlotsResult>();
    for (const z of zones) {
      map.set(z.nom, findGroupedFreeSlots(z, occupiedKeysSet, quantity));
    }
    return map;
  }, [zones, occupiedKeysSet, quantity]);

  const activeZone = useMemo(
    () => zones.find((z) => z.nom === activeZoneName) ?? zones[0] ?? null,
    [zones, activeZoneName]
  );

  const selectedSlotSet = useMemo(() => {
    const map = new Map<string, number>();
    selectedSlots.forEach((s, idx) => map.set(slotKey(s), idx + 1));
    return map;
  }, [selectedSlots]);

  const resolveConsumeWithAi = useCallback(
    async (commandText: string, fallbackVintage: number | null, fallbackQty: number, removeAll: boolean, fallbackZoneHint: string) => {
      const reqId = ++aiRequestIdRef.current;
      setAiLoading(true);
      setAiError('');
      try {
        const res = await parseVoiceWineCommand({
          transcript: commandText,
          availableZones: zones.map((z) => z.nom),
        });
        if (reqId !== aiRequestIdRef.current) return;

        const zoneMatched = res.zone_hint ? matchZoneFromHint(res.zone_hint, zones) : fallbackZoneHint;
        const resolvedQuery =
          res.wine_query?.trim() ||
          [res.wine_info?.producer, res.wine_info?.cuvee].filter(Boolean).join(' ').trim();
        const resolvedVintage =
          typeof res.wine_info?.vintage === 'number' && res.wine_info.vintage >= 1900 && res.wine_info.vintage <= 2035
            ? res.wine_info.vintage
            : fallbackVintage;
        const resolvedQty = removeAll
          ? fallbackQty
          : res.quantity > 0
            ? Math.max(1, Math.min(99, Math.round(res.quantity)))
            : fallbackQty;

        const match = matchWinesForVoiceCommand(winesList, slots, {
          wineQuery: resolvedQuery,
          vintage: resolvedVintage,
          zoneHint: zoneMatched || res.zone_hint,
        });

        setAiLoading(false);
        setRemoveRequestedQty(resolvedQty);
        setRemoveZoneHint(zoneMatched);
        setRemoveCandidates(match.candidates);
        setRemoveOutOfStock(match.outOfStockMatch);

        if (match.confidentSingle && match.best) {
          onRequestConsume({
            wine: match.best.wine,
            quantity: removeAll ? match.best.wine.stock : resolvedQty,
            preferredZoneName: zoneMatched || undefined,
            transcript: commandText,
          });
        }
      } catch (err) {
        if (reqId !== aiRequestIdRef.current) return;
        setAiLoading(false);
        setAiError(
          err instanceof Error
            ? err.message
            : 'Recherche IA indisponible — sélectionnez votre bouteille ci-dessous.'
        );
      }
    },
    [zones, winesList, slots, onRequestConsume]
  );

  const runAiAutofill = useCallback(
    async (commandText: string, fallbackVintage: number | null) => {
      const reqId = ++aiRequestIdRef.current;
      setAiLoading(true);
      setAiReady(false);
      setAiError('');

      try {
        const res: GeminiVoiceParseResult = await parseVoiceWineCommand({
          transcript: commandText,
          availableZones: zones.map((z) => z.nom),
        });

        if (reqId !== aiRequestIdRef.current) return;

        // If Gemini detected a remove/consume intent (e.g. colloquial French phrase missed by regex), switch to consume confirmation!
        if (res.action === 'remove' && !userEditedQuantityRef.current && !userChangedSlotsRef.current) {
          const zoneMatched = res.zone_hint ? matchZoneFromHint(res.zone_hint, zones) : '';
          const resolvedQuery =
            res.wine_query?.trim() ||
            [res.wine_info?.producer, res.wine_info?.cuvee].filter(Boolean).join(' ').trim();
          const resolvedVintage =
            typeof res.wine_info?.vintage === 'number' && res.wine_info.vintage >= 1900 && res.wine_info.vintage <= 2035
              ? res.wine_info.vintage
              : fallbackVintage;
          const resolvedQty = res.quantity > 0 ? Math.max(1, Math.min(99, Math.round(res.quantity))) : quantity;

          const match = matchWinesForVoiceCommand(winesList, slots, {
            wineQuery: resolvedQuery,
            vintage: resolvedVintage,
            zoneHint: zoneMatched || res.zone_hint,
          });

          setAiLoading(false);
          if (match.confidentSingle && match.best) {
            onRequestConsume({
              wine: match.best.wine,
              quantity: resolvedQty,
              preferredZoneName: zoneMatched || undefined,
              transcript: commandText,
            });
            return;
          }
          setRemoveRequestedQty(resolvedQty);
          setRemoveAllFlag(false);
          setRemoveZoneHint(zoneMatched);
          setRemoveCandidates(match.candidates);
          setRemoveOutOfStock(match.outOfStockMatch);
          setRemoveFilterText('');
          setStep('remove-select');
          return;
        }

        const info = res.wine_info;
        const resolvedName =
          res.wine_query?.trim() ||
          [info.producer, info.cuvee].filter(Boolean).join(' ').trim();

        const nextQty =
          !userEditedQuantityRef.current && res.quantity > 0
            ? Math.max(1, Math.min(99, Math.round(res.quantity)))
            : null;
        if (nextQty !== null) {
          setQuantity(nextQty);
        }

        const matchedHintZone = res.zone_hint ? matchZoneFromHint(res.zone_hint, zones) : '';
        if (!userChangedSlotsRef.current && (matchedHintZone || nextQty !== null)) {
          const targetQty = nextQty ?? quantity;
          if (matchedHintZone) {
            const zObj = zones.find((z) => z.nom === matchedHintZone);
            setActiveZoneName(matchedHintZone);
            if (zObj) {
              setSelectedSlots(findGroupedFreeSlots(zObj, occupiedKeysSet, targetQty).slots);
            }
          } else if (nextQty !== null) {
            const best = findBestZoneForGroupedSlots(zones, occupiedKeysSet, targetQty, defaultZoneName);
            if (best.zone) {
              setActiveZoneName(best.zone.nom);
              setSelectedSlots(best.result.slots);
            }
          }
        }

        const resolvedVintage =
          typeof info.vintage === 'number' && info.vintage >= 1900 && info.vintage <= 2035
            ? info.vintage
            : fallbackVintage;

        setDraft((prev) => ({
          ...prev,
          nom: resolvedName || prev.nom,
          producteur: info.producer?.trim() || prev.producteur,
          cuvee: info.cuvee?.trim() || prev.cuvee,
          couleur: WINE_COLORS.includes(info.color) ? info.color : prev.couleur,
          millesime: resolvedVintage ? String(resolvedVintage) : prev.millesime,
          pays: info.country?.trim() || prev.pays || 'France',
          region: info.region?.trim() || prev.region,
          appellation: info.appellation?.trim() || prev.appellation,
          cepages: info.grapes?.trim() || prev.cepages,
          formatBouteille: res.bottle_format?.trim() || prev.formatBouteille || '75 cl',
          degreAlcool: info.alcohol?.trim() || prev.degreAlcool,
          apogee: info.drink_window?.trim() || prev.apogee,
          tempService: info.serving_temp?.trim() || prev.tempService,
          estimation:
            typeof info.estimated_price_eur === 'number' && info.estimated_price_eur > 0
              ? String(Math.round(info.estimated_price_eur))
              : prev.estimation,
          commentaires: info.style_notes?.trim() || prev.commentaires,
          aiDecantingAdvice: info.decanting_advice?.trim() || '',
          aiStyleNotes: info.style_notes?.trim() || '',
          aiFoodPairings: Array.isArray(info.food_pairings)
            ? info.food_pairings.map((p) => String(p).trim()).filter(Boolean)
            : [],
          aiEstimationNote: info.estimation_note?.trim() || '',
        }));
        setAiReady(true);
        setAiLoading(false);

        // Background fetch real bottle label photo once AI resolves canonical wine metadata
        if (resolvedName || info.producer) {
          setPhotoLoading(true);
          try {
            const photoHits = await autoFetchRealBottlePhotos([
              {
                idVin: `voice-${reqId}`,
                nom: resolvedName || info.producer,
                producteur: info.producer || '',
                millesime: resolvedVintage,
                appellation: info.appellation || '',
                region: info.region || '',
                couleur: WINE_COLORS.includes(info.color) ? info.color : 'Rouge',
              },
            ]);
            if (reqId !== aiRequestIdRef.current) return;
            const hit = photoHits[0];
            if (hit?.dataUrl) {
              setDraft((prev) =>
                prev.photoUrl
                  ? prev
                  : {
                      ...prev,
                      photoUrl: hit.dataUrl,
                      photoSource: 'web',
                      photoSourceDomain: hit.sourceDomain || undefined,
                    }
              );
            }
          } catch {
            // Bottle photo is an optional enhancement; keep SVG bottle silhouette cleanly
          } finally {
            if (reqId === aiRequestIdRef.current) {
              setPhotoLoading(false);
            }
          }
        }
      } catch (err) {
        if (reqId !== aiRequestIdRef.current) return;
        setAiError(
          err instanceof Error
            ? err.message
            : 'Impossible de remplir automatiquement avec Gemini.'
        );
        setAiLoading(false);
      }
    },
    [zones, occupiedKeysSet, defaultZoneName, quantity, winesList, slots, onRequestConsume]
  );

  const proceedToPlacement = useCallback(
    (rawText: string) => {
      const cleanText = rawText.trim();
      if (!cleanText) return;
      stopAudioCapture();

      const parsed = parseVoiceCommandText(
        cleanText,
        zones.map((z) => z.nom)
      );
      userEditedQuantityRef.current = false;
      userChangedSlotsRef.current = false;

      setTranscript(cleanText);
      setQuantity(parsed.quantity);

      const hintedZoneName = matchZoneFromHint(parsed.zoneHint, zones);

      if (parsed.action === 'remove') {
        const match = matchWinesForVoiceCommand(winesList, slots, {
          wineQuery: parsed.wineQuery,
          vintage: parsed.vintage,
          zoneHint: hintedZoneName || parsed.zoneHint,
        });

        if (match.confidentSingle && match.best) {
          onRequestConsume({
            wine: match.best.wine,
            quantity: parsed.removeAll ? match.best.wine.stock : parsed.quantity,
            preferredZoneName: hintedZoneName || undefined,
            transcript: cleanText,
          });
          return;
        }

        setRemoveRequestedQty(parsed.quantity);
        setRemoveAllFlag(parsed.removeAll);
        setRemoveZoneHint(hintedZoneName);
        setRemoveCandidates(match.candidates);
        setRemoveOutOfStock(match.outOfStockMatch);
        setRemoveFilterText('');
        setAiError('');
        setStep('remove-select');

        if (match.candidates.length === 0) {
          void resolveConsumeWithAi(
            cleanText,
            parsed.vintage,
            parsed.quantity,
            parsed.removeAll,
            hintedZoneName
          );
        }
        return;
      }

      const hintedZoneObj = hintedZoneName ? zones.find((z) => z.nom === hintedZoneName) ?? null : null;

      if (hintedZoneObj) {
        const grouped = findGroupedFreeSlots(hintedZoneObj, occupiedKeysSet, parsed.quantity);
        setActiveZoneName(hintedZoneObj.nom);
        setSelectedSlots(grouped.slots);
      } else {
        const best = findBestZoneForGroupedSlots(
          zones,
          occupiedKeysSet,
          parsed.quantity,
          defaultZoneName
        );
        if (best.zone) {
          setActiveZoneName(best.zone.nom);
          setSelectedSlots(best.result.slots);
        } else {
          setSelectedSlots([]);
        }
      }

      const quickTitle = buildQuickTitle(parsed.wineQuery || cleanText);
      setDraft({
        ...EMPTY_DRAFT,
        nom: quickTitle,
        millesime: parsed.vintage ? String(parsed.vintage) : '',
        formatBouteille: parsed.bottleFormat || '75 cl',
      });

      setStep('placement');
      void runAiAutofill(cleanText, parsed.vintage);
    },
    [
      stopAudioCapture,
      zones,
      defaultZoneName,
      occupiedKeysSet,
      winesList,
      slots,
      onRequestConsume,
      resolveConsumeWithAi,
      runAiAutofill,
    ]
  );

  const startRecorderFallback = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setListeningMode('idle');
      setMicNotice('Le microphone n’est pas accessible sur ce navigateur. Saisissez ou collez votre commande ci-dessous.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      audioChunksRef.current = [];

      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : MediaRecorder.isTypeSupported('audio/mp4')
            ? 'audio/mp4'
            : '';

      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recorderRef.current = recorder;
      setListeningMode('recorder');
      setMicNotice('');

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        mediaStreamRef.current = null;
        recorderRef.current = null;

        const blob = new Blob(audioChunksRef.current, {
          type: recorder.mimeType || mimeType || 'audio/webm',
        });
        audioChunksRef.current = [];

        if (blob.size < 400) {
          setListeningMode('idle');
          return;
        }

        setListeningMode('transcribing');
        try {
          const dataUrl = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onerror = () => reject(new Error('Lecture audio impossible.'));
            reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
            reader.readAsDataURL(blob);
          });
          const spoken = await transcribeVoiceAudio(dataUrl);
          setTranscript(spoken);
          setListeningMode('idle');
          proceedToPlacement(spoken);
        } catch (err) {
          setListeningMode('idle');
          setMicNotice(
            err instanceof Error
              ? err.message
              : 'Transcription vocale indisponible. Vous pouvez saisir la commande manuellement.'
          );
        }
      };

      recorder.start();
    } catch {
      setListeningMode('idle');
      setMicNotice('Autorisation microphone refusée ou indisponible. Vous pouvez dicter ou saisir la commande ci-dessous.');
    }
  }, [proceedToPlacement]);

  const startVoiceCapture = useCallback(() => {
    stopAudioCapture();
    setMicNotice('');

    const RecognitionCtor = getSpeechRecognitionCtor();
    if (!RecognitionCtor) {
      void startRecorderFallback();
      return;
    }

    try {
      const recognition = new RecognitionCtor();
      recognition.lang = 'fr-FR';
      recognition.interimResults = true;
      recognition.continuous = false;
      recognition.maxAlternatives = 1;

      let latestFinal = '';
      let latestAny = '';
      let autoAdvanced = false;

      recognition.onresult = (event) => {
        let finalPart = '';
        let interimPart = '';
        for (let i = 0; i < event.results.length; i++) {
          const res = event.results[i];
          const text = res[0]?.transcript ?? '';
          if (res.isFinal) {
            finalPart += ` ${text}`;
          } else {
            interimPart += ` ${text}`;
          }
        }
        if (finalPart.trim()) {
          latestFinal = finalPart.trim();
          setTranscript(latestFinal);
          setInterimTranscript('');
        }
        if (interimPart.trim()) {
          latestAny = `${latestFinal} ${interimPart}`.trim();
          setInterimTranscript(interimPart.trim());
        } else {
          latestAny = latestFinal;
        }

        if (latestFinal && !autoAdvanced) {
          autoAdvanced = true;
          proceedToPlacement(latestFinal);
        }
      };

      recognition.onerror = (ev) => {
        const code = ev.error || '';
        recognitionRef.current = null;
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          setListeningMode('idle');
          setMicNotice('Accès au microphone refusé. Saisissez votre commande ci-dessous ou autorisez le micro.');
          return;
        }
        if (code === 'audio-capture' || code === 'network' || code === 'language-not-supported') {
          void startRecorderFallback();
          return;
        }
        setListeningMode('idle');
        if (code === 'no-speech') {
          setMicNotice('Aucune voix détectée. Appuyez sur le micro pour réessayer ou tapez votre demande.');
        }
      };

      recognition.onend = () => {
        recognitionRef.current = null;
        setListeningMode((prev) => (prev === 'speech' ? 'idle' : prev));
        setInterimTranscript('');
        const textToUse = latestFinal || latestAny;
        if (textToUse && !autoAdvanced) {
          autoAdvanced = true;
          proceedToPlacement(textToUse);
        }
      };

      recognitionRef.current = recognition;
      setListeningMode('speech');
      recognition.start();
    } catch {
      void startRecorderFallback();
    }
  }, [stopAudioCapture, startRecorderFallback, proceedToPlacement]);

  const handleStopVoiceCapture = () => {
    if (listeningMode === 'recorder' && recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
      return;
    }
    if (listeningMode === 'speech' && recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        stopAudioCapture();
      }
      return;
    }
    stopAudioCapture();
  };

  // Reset modal cleanly on open/close
  useEffect(() => {
    if (!open) {
      stopAudioCapture();
      aiRequestIdRef.current++;
      return;
    }
    setStep('listen');
    setTranscript('');
    setInterimTranscript('');
    setMicNotice('');
    setQuantity(1);
    setActiveZoneName(defaultZoneName || zones[0]?.nom || '');
    setSelectedSlots([]);
    setAiLoading(false);
    setAiReady(false);
    setAiError('');
    setPhotoLoading(false);
    setDraft(EMPTY_DRAFT);
    setRemoveCandidates([]);
    setRemoveOutOfStock(null);
    setRemoveZoneHint('');
    setRemoveRequestedQty(1);
    setRemoveAllFlag(false);
    setRemoveFilterText('');
    setMergeWithExisting(true);
    userEditedQuantityRef.current = false;
    userChangedSlotsRef.current = false;

    const timer = window.setTimeout(() => {
      startVoiceCapture();
    }, 120);
    return () => {
      window.clearTimeout(timer);
      stopAudioCapture();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  const handleToggleSlot = (zoneName: string, ligne: number, colonne: number) => {
    userChangedSlotsRef.current = true;
    const target: SlotCoord = { zoneName, ligne, colonne };
    const key = slotKey(target);
    setSelectedSlots((prev) => {
      const idx = prev.findIndex((s) => slotKey(s) === key);
      if (idx !== -1) {
        return prev.filter((_, i) => i !== idx);
      }
      if (prev.length >= quantity) {
        return [...prev.slice(1), target];
      }
      return [...prev, target];
    });
  };

  const handleAutoSelectFreeSlots = () => {
    if (!activeZone) return;
    userChangedSlotsRef.current = false;

    // If the user has fewer than `quantity` slots in another casier and wants to top up in this casier,
    // or wants a clean grouped placement in activeZone:
    const hasSelectedElsewhere = selectedSlots.some((s) => s.zoneName !== activeZone.nom);
    const remainingNeeded = quantity - selectedSlots.length;

    if (hasSelectedElsewhere && remainingNeeded > 0 && remainingNeeded < quantity) {
      const busyKeys = new Set(occupiedKeysSet);
      for (const s of selectedSlots) busyKeys.add(slotKey(s));
      const groupedRest = findGroupedFreeSlots(activeZone, busyKeys, remainingNeeded);
      setSelectedSlots((prev) => [...prev, ...groupedRest.slots]);
      return;
    }

    const grouped = findGroupedFreeSlots(activeZone, occupiedKeysSet, quantity);
    setSelectedSlots(grouped.slots);
  };

  const handleSelectZoneTab = (zone: CellarZone) => {
    setActiveZoneName(zone.nom);
    if (!userChangedSlotsRef.current) {
      const grouped = findGroupedFreeSlots(zone, occupiedKeysSet, quantity);
      setSelectedSlots(grouped.slots);
    }
  };

  const handleQuantityDelta = (delta: number) => {
    userEditedQuantityRef.current = true;
    const nextQty = Math.max(1, Math.min(99, quantity + delta));
    setQuantity(nextQty);
    if (!userChangedSlotsRef.current && activeZone) {
      const currentGrouping = findGroupedFreeSlots(activeZone, occupiedKeysSet, nextQty);
      if (currentGrouping.slots.length >= nextQty && currentGrouping.isGrouped) {
        setSelectedSlots(currentGrouping.slots);
      } else {
        const best = findBestZoneForGroupedSlots(zones, occupiedKeysSet, nextQty, activeZone.nom);
        if (best.zone) {
          setActiveZoneName(best.zone.nom);
          setSelectedSlots(best.result.slots);
        } else {
          setSelectedSlots(currentGrouping.slots);
        }
      }
    } else {
      setSelectedSlots((slotsPrev) => (slotsPrev.length > nextQty ? slotsPrev.slice(0, nextQty) : slotsPrev));
    }
  };

  const handleSaveFinal = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = draft.nom.trim();
    if (!cleanName) return;

    const millesimeNum = draft.millesime.trim()
      ? Math.round(parseFrenchNumber(draft.millesime) ?? 0) || null
      : null;

    const wine: Wine = {
      idVin: `VIN-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      idContact: '',
      nom: cleanName,
      millesime: millesimeNum,
      couleur: draft.couleur,
      stock: quantity,
      stockEnCave: selectedSlots.length,
      producteur: draft.producteur.trim(),
      pays: draft.pays.trim() || 'France',
      region: draft.region.trim(),
      appellation: draft.appellation.trim(),
      cepages: draft.cepages.trim(),
      formatBouteille: draft.formatBouteille.trim() || '75 cl',
      classement: '',
      cuvee: draft.cuvee.trim(),
      degreAlcool: parseFrenchNumber(draft.degreAlcool),
      reference: '',
      tags: '',
      apogee: draft.apogee.trim(),
      tempService: draft.tempService.trim(),
      estimation: parseFrenchNumber(draft.estimation),
      note: null,
      commentaires: draft.commentaires.trim(),
      idDocument: '',
      idDocumentCouverture: '',
      aiEnriched: aiReady,
      aiDecantingAdvice: draft.aiDecantingAdvice || undefined,
      aiStyleNotes: draft.aiStyleNotes || undefined,
      aiFoodPairings: draft.aiFoodPairings.length > 0 ? draft.aiFoodPairings : undefined,
      aiEstimationNote: draft.aiEstimationNote || undefined,
      photoUrl: draft.photoUrl || undefined,
      photoSource: draft.photoUrl ? draft.photoSource ?? 'web' : undefined,
      photoSourceDomain: draft.photoUrl ? draft.photoSourceDomain : undefined,
    };

    onConfirmSave(wine, selectedSlots, duplicateWine && mergeWithExisting ? duplicateWine.idVin : undefined);
  };

  const inputCls =
    'w-full rounded-xl bg-[#0b0a09] border border-white/[0.08] focus:border-[#c9a86c]/70 focus:outline-none px-3.5 py-2 text-sm text-[#f4efe8] placeholder:text-[#8e8276] transition-colors';
  const labelCls = 'block text-xs text-[#a89c8f] mb-1';

  const activeZoneFreeCount = activeZone ? zoneFreeCounts.get(activeZone.nom) ?? 0 : 0;
  const remainingToSelect = Math.max(0, quantity - selectedSlots.length);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-0 md:p-4 bg-black/82 backdrop-blur-[3px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Ajout vocal de bouteilles"
        onClick={(e) => e.stopPropagation()}
        className="w-full h-full md:h-auto md:max-h-[92vh] md:max-w-3xl bg-[#12100e] md:border md:border-white/[0.08] md:rounded-2xl flex flex-col shadow-2xl overflow-hidden"
      >
        {/* Modal Header */}
        <div className="px-5 md:px-6 py-4 border-b border-white/[0.06] flex items-center justify-between gap-4 shrink-0">
          <div>
            <div className="flex items-center gap-2">
              <Mic className="w-4 h-4 text-[#c9a86c]" aria-hidden="true" />
              <h2 className="font-serif text-2xl font-semibold text-[#f4efe8]">
                Commande vocale
              </h2>
            </div>
            <p className="text-xs text-[#8e8276] mt-0.5">
              {step === 'listen' && 'Dictez un ajout ou une suppression de bouteilles'}
              {step === 'placement' && 'Étape 2/3 · Choisissez le casier et les emplacements'}
              {step === 'review' && 'Étape 3/3 · Fiche pré-remplie automatiquement par l’IA'}
              {step === 'remove-select' && 'Choisissez la référence en stock à sortir'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer la commande vocale"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-[#9a8d80] hover:text-[#f4efe8] hover:bg-[#24201d] transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* STEP 1: VOICE CAPTURE */}
        {step === 'listen' && (
          <div className="flex-1 overflow-y-auto p-5 md:p-8 flex flex-col justify-between gap-6">
            <div className="flex flex-col items-center text-center space-y-5 pt-2">
              <button
                type="button"
                onClick={
                  listeningMode === 'speech' || listeningMode === 'recorder'
                    ? handleStopVoiceCapture
                    : startVoiceCapture
                }
                disabled={listeningMode === 'transcribing'}
                aria-label={
                  listeningMode === 'speech' || listeningMode === 'recorder'
                    ? 'Arrêter l’écoute'
                    : 'Démarrer le microphone'
                }
                className={`relative w-24 h-24 rounded-full flex items-center justify-center transition-all cursor-pointer ${
                  listeningMode === 'speech' || listeningMode === 'recorder'
                    ? 'bg-[#7c2434] text-[#f4efe8] ring-4 ring-[#c9a86c]/35 shadow-[0_0_32px_rgba(124,36,52,0.55)]'
                    : listeningMode === 'transcribing'
                      ? 'bg-[#231d17] text-[#c9a86c] border border-[#c9a86c]/40'
                      : 'bg-[#1c1815] hover:bg-[#25201b] text-[#e3c994] border border-[#c9a86c]/40'
                }`}
              >
                {listeningMode === 'transcribing' ? (
                  <Loader2 className="w-9 h-9 animate-spin" aria-hidden="true" />
                ) : listeningMode === 'speech' || listeningMode === 'recorder' ? (
                  <>
                    <span
                      aria-hidden="true"
                      className="absolute inset-0 rounded-full border border-[#e3c994]/50 animate-ping"
                    />
                    <Square className="w-7 h-7 fill-current" aria-hidden="true" />
                  </>
                ) : (
                  <Mic className="w-9 h-9" aria-hidden="true" />
                )}
              </button>

              <div className="space-y-1.5 max-w-md">
                <p className="text-sm font-medium text-[#f4efe8]">
                  {listeningMode === 'speech' && 'À l’écoute… parlez naturellement'}
                  {listeningMode === 'recorder' && 'Enregistrement en cours… touchez pour terminer'}
                  {listeningMode === 'transcribing' && 'Transcription vocale en cours…'}
                  {listeningMode === 'idle' && 'Appuyez sur le micro ou saisissez votre commande'}
                </p>
                <p className="text-xs text-[#8e8276]">
                  Ajouter : « Ajoutes 6 bouteilles de Château Chasse-Spleen 2025 »
                </p>
                <p className="text-xs text-[#8e8276]">
                  Supprimer : « Supprime mes 6 Chasse-Spleen 2025 »
                </p>
              </div>

              {interimTranscript && (
                <div className="px-4 py-2 rounded-xl bg-[#1a1612] border border-[#c9a86c]/30 text-sm text-[#e3c994] italic max-w-lg">
                  « {interimTranscript} »
                </div>
              )}

              {micNotice && (
                <div className="flex items-start gap-2 text-left text-xs text-[#e6c79c] bg-[#211a12] border border-[#c9a86c]/35 rounded-xl px-3.5 py-2.5 max-w-lg w-full">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#c9a86c]" aria-hidden="true" />
                  <span>{micNotice}</span>
                </div>
              )}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (transcript.trim()) proceedToPlacement(transcript);
              }}
              className="space-y-3 max-w-xl w-full mx-auto"
            >
              <div>
                <label htmlFor="voice-transcript-input" className={labelCls}>
                  Commande vocale (modifiable)
                </label>
                <input
                  id="voice-transcript-input"
                  type="text"
                  value={transcript}
                  onChange={(e) => setTranscript(e.target.value)}
                  placeholder="Ex : supprime mes 6 chasse spleen 2025"
                  className={`${inputCls} py-3 text-base`}
                />
              </div>

              <div className="flex items-center justify-between gap-3 pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[40px] px-4 rounded-full text-sm text-[#bdb2a5] hover:text-[#f4efe8] cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={!transcript.trim() || listeningMode === 'transcribing'}
                  className="min-h-[42px] px-5 rounded-full bg-[#7c2434] hover:bg-[#932c3f] disabled:opacity-40 text-sm font-medium text-[#f4efe8] inline-flex items-center gap-2 transition-colors cursor-pointer"
                >
                  <span>Continuer</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </form>
          </div>
        )}

        {/* STEP: VOICE REMOVE DISAMBIGUATION */}
        {step === 'remove-select' && (() => {
          const fallbackPool = removeCandidates.length > 0
            ? removeCandidates
            : winesList
                .filter((w) => w.stock > 0)
                .filter((w) => {
                  const q = removeFilterText.trim().toLowerCase();
                  if (!q) return false;
                  return (
                    w.nom.toLowerCase().includes(q) ||
                    w.producteur.toLowerCase().includes(q) ||
                    w.appellation.toLowerCase().includes(q) ||
                    String(w.millesime ?? '').includes(q)
                  );
                })
                .slice(0, 8)
                .map((wine) => ({
                  wine,
                  score: 50,
                  vintageMatched: false,
                  placedZones: Array.from(new Set(slots.filter((s) => s.idVin === wine.idVin).map((s) => s.zoneName))),
                }));

          return (
            <div className="flex-1 flex flex-col overflow-hidden">
              <div className="flex-1 overflow-y-auto px-5 md:px-6 py-4 space-y-4">
                <div className="rounded-xl border border-[#c9a86c]/30 bg-[#171411] p-3.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs text-[#c9a86c]">Commande reconnue</div>
                    <p className="text-sm text-[#f4efe8] font-medium truncate mt-0.5">
                      « {transcript} »
                    </p>
                  </div>
                  <span className="shrink-0 px-2.5 py-1 rounded-full bg-[#7c2434]/45 border border-[#f0b260]/40 font-mono text-xs text-[#f4efe8] tabular-nums">
                    {removeAllFlag ? 'Tout le stock' : `-${removeRequestedQty}`}
                  </span>
                </div>

                {aiLoading && (
                  <div className="flex items-center gap-2.5 px-4 py-3 rounded-xl border border-[#c9a86c]/30 bg-[#171411] text-xs text-[#e0c38e]">
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                    <span>Recherche de la bouteille correspondante dans votre cave…</span>
                  </div>
                )}

                {!aiLoading && removeCandidates.length === 0 && (
                  <div className="rounded-xl border border-white/[0.08] bg-[#161310] p-4 space-y-3">
                    <p className="text-sm text-[#e6c79c]">
                      {removeOutOfStock
                        ? `« ${removeOutOfStock.nom}${removeOutOfStock.millesime ? ` ${removeOutOfStock.millesime}` : ''} » est déjà à 0 bouteille en stock.`
                        : 'Aucune bouteille en stock ne correspond exactement à cette commande.'}
                    </p>
                    <div>
                      <label htmlFor="voice-remove-search" className={labelCls}>
                        Chercher manuellement dans votre stock
                      </label>
                      <input
                        id="voice-remove-search"
                        type="text"
                        value={removeFilterText}
                        onChange={(e) => setRemoveFilterText(e.target.value)}
                        placeholder="Nom du vin, domaine ou millésime…"
                        className={inputCls}
                      />
                    </div>
                  </div>
                )}

                {aiError && (
                  <div className="text-xs text-[#f29aa7] px-1">{aiError}</div>
                )}

                {fallbackPool.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-xs text-[#9e9286]">
                      {removeCandidates.length > 1
                        ? 'Plusieurs millésimes ou références correspondent — touchez celui à sortir :'
                        : 'Touchez la bouteille pour ouvrir la confirmation sur le plan :'}
                    </p>
                    <div className="space-y-2">
                      {fallbackPool.map(({ wine, placedZones }) => (
                        <button
                          key={wine.idVin}
                          type="button"
                          onClick={() =>
                            onRequestConsume({
                              wine,
                              quantity: removeAllFlag ? wine.stock : removeRequestedQty,
                              preferredZoneName: removeZoneHint || undefined,
                              transcript,
                            })
                          }
                          className="w-full text-left rounded-xl border border-white/[0.08] hover:border-[#c9a86c]/60 bg-[#171411] hover:bg-[#1e1915] p-3 flex items-center justify-between gap-3 transition-colors cursor-pointer"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <WineBottleThumb wine={wine} size="xs" />
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="font-serif text-base font-medium text-[#f4efe8] truncate">
                                  {wine.nom}
                                </span>
                                {wine.millesime && (
                                  <span className="font-mono text-xs text-[#d9bd86] tabular-nums shrink-0">
                                    {wine.millesime}
                                  </span>
                                )}
                              </div>
                              <div className="text-xs text-[#8e8276] truncate mt-0.5">
                                {wine.appellation || wine.region || wine.couleur}
                                {placedZones.length > 0 ? ` · ${placedZones.join(', ')}` : ' · À placer'}
                              </div>
                            </div>
                          </div>
                          <div className="shrink-0 text-right">
                            <span className="font-mono text-xs text-[#bdb2a5] tabular-nums block">
                              Stock : {wine.stock}
                            </span>
                            <span className="text-[11px] font-medium text-[#e3c994]">
                              Sortir {removeAllFlag ? wine.stock : Math.min(wine.stock, removeRequestedQty)} →
                            </span>
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="px-5 md:px-6 py-4 border-t border-white/[0.06] bg-[#0e0c0b] flex items-center justify-between gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => setStep('listen')}
                  className="min-h-[40px] px-3 rounded-full text-xs text-[#bdb2a5] hover:text-[#f4efe8] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Dicter à nouveau</span>
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[40px] px-4 rounded-full text-xs text-[#bdb2a5] hover:text-[#f4efe8] cursor-pointer"
                >
                  Fermer
                </button>
              </div>
            </div>
          );
        })()}

        {/* STEP 2: CASIER & RACK SLOT PICKER */}
        {step === 'placement' && (
          <div className="flex-1 flex flex-col overflow-hidden">
            <div className="flex-1 overflow-y-auto px-5 md:px-6 py-4 space-y-4">
              {/* Recognized command summary + live AI status */}
              <div className="rounded-xl border border-white/[0.08] bg-[#171411] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-serif text-lg text-[#f4efe8] font-medium truncate">
                      {draft.nom || transcript}
                    </span>
                    {draft.millesime && (
                      <span className="font-mono text-xs text-[#d9bd86] tabular-nums">
                        {draft.millesime}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 text-xs">
                    {aiLoading ? (
                      <span className="inline-flex items-center gap-1.5 text-[#c9a86c]">
                        <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                        Préparation automatique de la fiche par l’IA…
                      </span>
                    ) : aiReady ? (
                      <span className="inline-flex items-center gap-1.5 text-[#9fd1a8]">
                        <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        Fiche œnologique prête ({draft.appellation || draft.region || draft.couleur})
                      </span>
                    ) : aiError ? (
                      <span className="text-[#f29aa7]">IA indisponible — saisie manuelle possible</span>
                    ) : null}
                  </div>
                </div>

                {/* Editable quantity stepper */}
                <div className="flex items-center gap-2 shrink-0 self-start sm:self-center">
                  <span className="text-xs text-[#8e8276]">Quantité</span>
                  <div className="inline-flex items-center rounded-full border border-white/[0.1] bg-[#0e0c0b]">
                    <button
                      type="button"
                      onClick={() => handleQuantityDelta(-1)}
                      aria-label="Diminuer la quantité"
                      className="w-8 h-8 flex items-center justify-center text-[#bdb2a5] hover:text-[#f4efe8] cursor-pointer"
                    >
                      <Minus className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                    <span
                      data-testid="voice-quantity-value"
                      className="w-7 text-center font-mono text-sm font-semibold text-[#f4efe8] tabular-nums"
                    >
                      {quantity}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleQuantityDelta(1)}
                      aria-label="Augmenter la quantité"
                      className="w-8 h-8 flex items-center justify-center text-[#bdb2a5] hover:text-[#f4efe8] cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </div>

              {/* Casier / Zone selector */}
              {zones.length > 0 ? (
                <>
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-medium text-[#bdb2a5]">
                        Casier de destination
                      </span>
                      <span className="text-xs text-[#c9a86c] font-mono tabular-nums">
                        {selectedSlots.length} / {quantity} sélectionnée{selectedSlots.length > 1 ? 's' : ''}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {zones.map((z) => {
                        const free = zoneFreeCounts.get(z.nom) ?? 0;
                        const active = activeZone?.id === z.id;
                        const selectedInZone = selectedSlots.filter((s) => s.zoneName === z.nom).length;
                        const grouping = zoneGroupings.get(z.nom);
                        const fitsAllGrouped = Boolean(
                          quantity > 1 && grouping && grouping.slots.length >= quantity && grouping.isGrouped
                        );
                        return (
                          <button
                            key={z.id}
                            type="button"
                            onClick={() => handleSelectZoneTab(z)}
                            className={`px-3.5 py-2 rounded-xl border text-left transition-colors cursor-pointer ${
                              active
                                ? 'bg-[#251f18] border-[#c9a86c]/70 text-[#f4efe8]'
                                : 'bg-[#171411] border-white/[0.08] text-[#9e9286] hover:text-[#f4efe8] hover:border-white/[0.18]'
                            }`}
                          >
                            <div className="text-xs font-medium flex items-center gap-1.5">
                              <span>{z.nom}</span>
                              {selectedInZone > 0 && (
                                <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-[#c9a86c]/20 text-[#e3c994]">
                                  +{selectedInZone}
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] font-mono tabular-nums text-[#8e8276] mt-0.5 flex items-center gap-1.5">
                              <span>{free} libre{free > 1 ? 's' : ''}</span>
                              {quantity > 1 && grouping && (
                                <span className={fitsAllGrouped ? 'text-[#9fd1a8]' : 'text-[#8e8276]'}>
                                  · {fitsAllGrouped ? grouping.label : free >= quantity ? 'fractionné' : `max ${free}`}
                                </span>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Quick grouped auto-fill helper bar */}
                  {activeZone && (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={activeZoneFreeCount === 0}
                          onClick={handleAutoSelectFreeSlots}
                          className="min-h-[34px] px-3.5 rounded-full bg-[#c9a86c]/15 hover:bg-[#c9a86c]/25 border border-[#c9a86c]/45 disabled:opacity-40 text-[#e3c994] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <Wand2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>
                            {quantity > 1
                              ? remainingToSelect > 0 && selectedSlots.some((s) => s.zoneName !== activeZone.nom)
                                ? `Compléter ${Math.min(remainingToSelect, activeZoneFreeCount)} places regroupées ici`
                                : `Regrouper ${Math.min(quantity, activeZoneFreeCount)} bouteilles ici`
                              : 'Sélectionner 1 place libre'}
                          </span>
                        </button>
                        {quantity > 1 && selectedSlots.length > 0 && (() => {
                          const activeGrouping = zoneGroupings.get(activeZone.nom);
                          const isShowingAutoZone =
                            !userChangedSlotsRef.current &&
                            selectedSlots.every((s) => s.zoneName === activeZone.nom);
                          if (!isShowingAutoZone || !activeGrouping) return null;
                          return (
                            <span
                              data-testid="voice-grouping-badge"
                              className={`text-[11px] font-medium ${
                                activeGrouping.isGrouped ? 'text-[#9fd1a8]' : 'text-[#e6c79c]'
                              }`}
                            >
                              {activeGrouping.label}
                            </span>
                          );
                        })()}
                      </div>

                      {selectedSlots.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            userChangedSlotsRef.current = true;
                            setSelectedSlots([]);
                          }}
                          className="text-xs text-[#8e8276] hover:text-[#f4efe8] underline cursor-pointer"
                        >
                          Effacer la sélection
                        </button>
                      )}
                    </div>
                  )}

                  {/* Interactive rack cubby grid */}
                  {activeZone && (
                    <div className="rack-cabinet rounded-2xl border border-white/[0.07] p-3 sm:p-4 overflow-x-auto">
                      <div
                        className="grid gap-1.5 mx-auto w-fit max-w-full"
                        style={{
                          gridTemplateColumns: `20px repeat(${activeZone.colonnes}, minmax(40px, 48px))`,
                        }}
                        data-testid="voice-rack-picker"
                      >
                        <div />
                        {Array.from({ length: activeZone.colonnes }, (_, ci) => (
                          <div
                            key={`vc-${ci + 1}`}
                            className="text-center text-[9px] font-mono tabular-nums text-[#6d6055]"
                          >
                            C{ci + 1}
                          </div>
                        ))}

                        {Array.from({ length: activeZone.lignes }, (_, ri) => {
                          const ligne = ri + 1;
                          return (
                            <div key={`vrow-${ligne}`} className="contents">
                              <div className="flex items-center justify-center text-[9px] font-mono tabular-nums text-[#6d6055]">
                                L{ligne}
                              </div>
                              {Array.from({ length: activeZone.colonnes }, (_, ci) => {
                                const colonne = ci + 1;
                                const key = `${activeZone.nom}::${ligne}::${colonne}`;
                                const occupied = occupiedSlotsMap.get(key);
                                const occupiedWine = occupied ? winesById.get(occupied.idVin) : undefined;
                                const selectedOrder = selectedSlotSet.get(key);

                                if (occupied && occupiedWine) {
                                  const cap = RACK_CAPSULE_STYLES[occupiedWine.couleur];
                                  return (
                                    <div
                                      key={key}
                                      title={`${occupiedWine.nom} ${occupiedWine.millesime ?? ''} (occupé)`}
                                      className="rack-cubby rounded-lg h-[42px] sm:h-[46px] flex items-center justify-center opacity-50"
                                    >
                                      <span
                                        className="w-[30px] h-[30px] sm:w-[34px] sm:h-[34px] rounded-full flex items-center justify-center"
                                        style={{ background: cap.outerRing }}
                                      >
                                        <span
                                          className={`w-[72%] h-[72%] rounded-full flex items-center justify-center ${cap.textColor}`}
                                          style={{ background: cap.innerCap }}
                                        >
                                          <span className="font-mono text-[9px] font-medium tabular-nums">
                                            {formatShortVintage(occupiedWine.millesime)}
                                          </span>
                                        </span>
                                      </span>
                                    </div>
                                  );
                                }

                                return (
                                  <button
                                    key={key}
                                    type="button"
                                    onClick={() => handleToggleSlot(activeZone.nom, ligne, colonne)}
                                    aria-label={`Emplacement libre ${activeZone.nom} L${ligne} C${colonne}${selectedOrder ? `, sélectionné #${selectedOrder}` : ''}`}
                                    aria-pressed={Boolean(selectedOrder)}
                                    className={`h-[42px] sm:h-[46px] rounded-lg flex items-center justify-center transition-all cursor-pointer ${
                                      selectedOrder
                                        ? 'bg-[#c9a86c]/25 border border-[#e3c994] ring-1 ring-[#e3c994] text-[#f4efe8] shadow-[0_0_12px_rgba(227,201,148,0.28)]'
                                        : 'rack-cubby hover:brightness-125 text-[#6e6054]'
                                    }`}
                                  >
                                    {selectedOrder ? (
                                      <span className="font-mono text-[11px] font-semibold text-[#e3c994] tabular-nums">
                                        #{selectedOrder}
                                      </span>
                                    ) : (
                                      <Plus className="w-3 h-3 opacity-55" aria-hidden="true" />
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <div className="rounded-xl border border-white/[0.07] bg-[#161310] p-5 text-center text-xs text-[#9e9286]">
                  Aucun casier configuré pour l’instant. Vos {quantity} bouteille(s) seront ajoutées dans « À placer ».
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="px-5 md:px-6 py-4 border-t border-white/[0.06] bg-[#0e0c0b] flex flex-wrap items-center justify-between gap-3 shrink-0">
              <button
                type="button"
                onClick={() => setStep('listen')}
                className="min-h-[40px] px-3 rounded-full text-xs text-[#bdb2a5] hover:text-[#f4efe8] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Dicter à nouveau</span>
              </button>

              <button
                type="button"
                onClick={() => setStep('review')}
                className="min-h-[40px] px-5 rounded-full bg-[#7c2434] hover:bg-[#932c3f] text-sm font-medium text-[#f4efe8] inline-flex items-center gap-2 transition-colors cursor-pointer"
              >
                <span>
                  {selectedSlots.length > 0
                    ? `Valider ${selectedSlots.length} place${selectedSlots.length > 1 ? 's' : ''} et remplir la fiche`
                    : 'Continuer sans placer'}
                </span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}

        {/* STEP 3: AI AUTO-FILLED REVIEW & SAVE */}
        {step === 'review' && (
          <form onSubmit={handleSaveFinal} className="flex-1 flex flex-col overflow-hidden">
            <div className="flex-1 overflow-y-auto px-5 md:px-6 py-5 space-y-5">
              {/* Placement summary + bottle preview */}
              <div className="flex items-start gap-4 p-4 rounded-xl bg-[#0b0a09] border border-white/[0.07]">
                <WineBottleThumb
                  wine={{
                    couleur: draft.couleur,
                    region: draft.region,
                    appellation: draft.appellation,
                    cepages: draft.cepages,
                    nom: draft.nom,
                    photoUrl: draft.photoUrl || undefined,
                    photoSource: draft.photoSource,
                  }}
                  size="sm"
                />
                <div className="flex-1 min-w-0 space-y-1.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-medium text-[#c9a86c] inline-flex items-center gap-1">
                      <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
                      {selectedSlots.length > 0
                        ? `${selectedSlots.length} placée${selectedSlots.length > 1 ? 's' : ''}`
                        : '0 placée'}
                    </span>
                    {quantity > selectedSlots.length && (
                      <span className="text-xs text-[#8e8276]">
                        · {quantity - selectedSlots.length} à placer
                      </span>
                    )}
                  </div>
                  {selectedSlots.length > 0 && (
                    <p className="text-[11px] font-mono tabular-nums text-[#bdb2a5] truncate">
                      {selectedSlots
                        .slice(0, 6)
                        .map((s) => `${s.zoneName} L${s.ligne}C${s.colonne}`)
                        .join(' · ')}
                      {selectedSlots.length > 6 ? ' …' : ''}
                    </p>
                  )}
                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    {photoLoading ? (
                      <span className="text-xs text-[#c9a86c] inline-flex items-center gap-1.5">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                        Recherche de l’étiquette…
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={!draft.nom.trim() && !draft.producteur.trim()}
                        onClick={() => setPhotoPickerOpen(true)}
                        className="text-xs font-medium text-[#e3c994] hover:text-[#f4efe8] disabled:opacity-40 inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <ImagePlus className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{draft.photoUrl ? 'Changer l’étiquette' : 'Chercher la vraie étiquette'}</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* AI status / retry banner */}
              {aiLoading && (
                <div className="flex items-center gap-2.5 px-4 py-3 rounded-xl border border-[#c9a86c]/30 bg-[#171411] text-xs text-[#e0c38e]">
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                  <span>Remplissage automatique des informations œnologiques avec l’IA…</span>
                </div>
              )}

              {aiError && (
                <div className="flex items-start justify-between gap-3 px-4 py-3 rounded-xl border border-[#702a36] bg-[#2a1518] text-xs text-[#f29aa7]">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{aiError}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void runAiAutofill(transcript, Number(draft.millesime) || null)}
                    className="shrink-0 underline font-medium text-[#f4efe8] cursor-pointer"
                  >
                    Réessayer
                  </button>
                </div>
              )}

              {aiReady && !aiLoading && (
                <div className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl border border-[#c9a86c]/25 bg-[#171411] text-xs text-[#e0c38e]">
                  <span className="inline-flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    Informations complétées automatiquement par l’IA (modifiables ci-dessous).
                  </span>
                  <button
                    type="button"
                    onClick={() => void runAiAutofill(transcript, Number(draft.millesime) || null)}
                    className="text-[#c8a56a] hover:text-[#f4efe8] underline shrink-0 cursor-pointer"
                  >
                    Actualiser
                  </button>
                </div>
              )}

              {duplicateWine && (
                <div className="rounded-xl border border-[#c9a86c]/45 bg-[#201911] p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                  <div className="space-y-0.5 text-[#f0dec0]">
                    <div className="font-medium">
                      Référence déjà présente : « {duplicateWine.nom} »
                      {duplicateWine.millesime ? ` ${duplicateWine.millesime}` : ''}
                    </div>
                    <div className="text-[#cdb892]">
                      Stock actuel : {duplicateWine.stock} bt ·{' '}
                      {mergeWithExisting
                        ? `+{quantity} seront ajoutées à cette fiche.`
                        : 'Une nouvelle fiche séparée sera créée.'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setMergeWithExisting((v) => !v)}
                    className="min-h-[38px] px-3.5 rounded-full border border-[#c9a86c]/55 bg-[#2c2216] hover:bg-[#3a2d1d] text-[#f4efe8] font-medium whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {mergeWithExisting ? 'Créer une fiche à part' : `Fusionner (+${quantity})`}
                  </button>
                </div>
              )}

              {/* Editable AI-prefilled wine fields */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label htmlFor="vf-nom" className={labelCls}>Nom du vin *</label>
                  <input
                    id="vf-nom"
                    type="text"
                    required
                    value={draft.nom}
                    onChange={(e) => setDraft((p) => ({ ...p, nom: e.target.value }))}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label htmlFor="vf-producteur" className={labelCls}>Producteur / Château</label>
                  <input
                    id="vf-producteur"
                    type="text"
                    value={draft.producteur}
                    onChange={(e) => setDraft((p) => ({ ...p, producteur: e.target.value }))}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label htmlFor="vf-cuvee" className={labelCls}>Cuvée</label>
                  <input
                    id="vf-cuvee"
                    type="text"
                    value={draft.cuvee}
                    onChange={(e) => setDraft((p) => ({ ...p, cuvee: e.target.value }))}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label htmlFor="vf-couleur" className={labelCls}>Couleur</label>
                  <select
                    id="vf-couleur"
                    value={draft.couleur}
                    onChange={(e) => setDraft((p) => ({ ...p, couleur: e.target.value as WineColor }))}
                    className={inputCls}
                  >
                    {WINE_COLORS.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="vf-millesime" className={labelCls}>Millésime</label>
                    <input
                      id="vf-millesime"
                      type="number"
                      min={1900}
                      max={2035}
                      value={draft.millesime}
                      onChange={(e) => setDraft((p) => ({ ...p, millesime: e.target.value }))}
                      className={`${inputCls} font-mono tabular-nums`}
                    />
                  </div>
                  <div>
                    <label htmlFor="vf-quantite" className={labelCls}>Quantité</label>
                    <input
                      id="vf-quantite"
                      type="number"
                      min={Math.max(1, selectedSlots.length)}
                      max={99}
                      value={quantity}
                      onChange={(e) => {
                        userEditedQuantityRef.current = true;
                        const val = Math.max(Math.max(1, selectedSlots.length), Math.min(99, Number(e.target.value) || 1));
                        setQuantity(val);
                      }}
                      className={`${inputCls} font-mono tabular-nums`}
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="vf-appellation" className={labelCls}>Appellation</label>
                  <input
                    id="vf-appellation"
                    type="text"
                    value={draft.appellation}
                    onChange={(e) => setDraft((p) => ({ ...p, appellation: e.target.value }))}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label htmlFor="vf-region" className={labelCls}>Région</label>
                  <input
                    id="vf-region"
                    type="text"
                    value={draft.region}
                    onChange={(e) => setDraft((p) => ({ ...p, region: e.target.value }))}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label htmlFor="vf-cepages" className={labelCls}>Cépages</label>
                  <input
                    id="vf-cepages"
                    type="text"
                    value={draft.cepages}
                    onChange={(e) => setDraft((p) => ({ ...p, cepages: e.target.value }))}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label htmlFor="vf-apogee" className={labelCls}>Apogée</label>
                  <input
                    id="vf-apogee"
                    type="text"
                    value={draft.apogee}
                    onChange={(e) => setDraft((p) => ({ ...p, apogee: e.target.value }))}
                    className={`${inputCls} font-mono tabular-nums`}
                  />
                </div>
                <div className="grid grid-cols-3 gap-2 sm:col-span-2">
                  <div>
                    <label htmlFor="vf-temp" className={labelCls}>T° service</label>
                    <input
                      id="vf-temp"
                      type="text"
                      value={draft.tempService}
                      onChange={(e) => setDraft((p) => ({ ...p, tempService: e.target.value }))}
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label htmlFor="vf-alcool" className={labelCls}>Alcool (%)</label>
                    <input
                      id="vf-alcool"
                      type="text"
                      value={draft.degreAlcool}
                      onChange={(e) => setDraft((p) => ({ ...p, degreAlcool: e.target.value }))}
                      className={`${inputCls} font-mono tabular-nums`}
                    />
                  </div>
                  <div>
                    <label htmlFor="vf-estimation" className={labelCls}>Estimation (€)</label>
                    <input
                      id="vf-estimation"
                      type="text"
                      value={draft.estimation}
                      onChange={(e) => setDraft((p) => ({ ...p, estimation: e.target.value }))}
                      className={`${inputCls} font-mono tabular-nums`}
                    />
                  </div>
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="vf-notes" className={labelCls}>Notes de dégustation</label>
                  <textarea
                    id="vf-notes"
                    rows={2}
                    value={draft.commentaires}
                    onChange={(e) => setDraft((p) => ({ ...p, commentaires: e.target.value }))}
                    className={inputCls}
                  />
                </div>
                {(draft.aiFoodPairings.length > 0 || draft.aiDecantingAdvice || draft.aiEstimationNote) && (
                  <div className="sm:col-span-2 rounded-xl border border-white/[0.06] bg-[#161310] p-3.5 text-xs space-y-1.5 text-[#bdb2a5]">
                    {draft.aiDecantingAdvice && (
                      <div>
                        <strong className="text-[#f4efe8]">Carafage :</strong> {draft.aiDecantingAdvice}
                      </div>
                    )}
                    {draft.aiFoodPairings.length > 0 && (
                      <div>
                        <strong className="text-[#f4efe8]">Accords :</strong> {draft.aiFoodPairings.join(', ')}
                      </div>
                    )}
                    {draft.aiEstimationNote && (
                      <div className="text-[#8e8276] italic">{draft.aiEstimationNote}</div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Footer */}
            <div className="px-5 md:px-6 py-4 border-t border-white/[0.06] bg-[#0e0c0b] flex flex-wrap items-center justify-between gap-3 shrink-0">
              <button
                type="button"
                onClick={() => setStep('placement')}
                className="min-h-[40px] px-3 rounded-full text-xs text-[#bdb2a5] hover:text-[#f4efe8] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Modifier le casier</span>
              </button>

              <button
                type="submit"
                disabled={!draft.nom.trim()}
                className="min-h-[40px] px-5 rounded-full bg-[#7c2434] hover:bg-[#932c3f] disabled:opacity-40 text-sm font-medium text-[#f4efe8] inline-flex items-center gap-2 transition-colors cursor-pointer"
              >
                <Check className="w-4 h-4" aria-hidden="true" />
                <span>
                  {duplicateWine && mergeWithExisting
                    ? `Ajouter +${quantity} à la fiche existante`
                    : `Enregistrer ${quantity} ${quantity > 1 ? 'bouteilles' : 'bouteille'}`}
                </span>
              </button>
            </div>
          </form>
        )}
      </div>

      <RealPhotoPickerModal
        open={photoPickerOpen}
        wine={{
          nom: draft.nom,
          producteur: draft.producteur,
          millesime: draft.millesime ? Number(draft.millesime) || null : null,
          appellation: draft.appellation,
          region: draft.region,
          couleur: draft.couleur,
        }}
        onClose={() => setPhotoPickerOpen(false)}
        onSelectPhoto={(dataUrl, domain) => {
          setDraft((prev) => ({
            ...prev,
            photoUrl: dataUrl,
            photoSource: 'web',
            photoSourceDomain: domain || undefined,
          }));
        }}
      />
    </div>
  );
}
