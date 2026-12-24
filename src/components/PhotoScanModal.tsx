import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  X,
  Camera,
  ImagePlus,
  RefreshCw,
  Loader2,
  Check,
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Minus,
  Plus,
  Trash2,
  Pencil,
  MapPin,
  RotateCcw,
  SwitchCamera,
} from 'lucide-react';
import type {
  CellarSlot,
  CellarZone,
  Wine,
  WineColor,
} from '../types/cellar';
import { findDuplicateWine, type SlotCoord } from '../utils/cellarActions';
import {
  allocateBatchSlots,
  batchSlotKey,
  type BatchSaveEntry,
} from '../utils/batchPlacement';
import { parseFrenchNumber } from '../utils/plocParser';
import { WINE_COLORS } from '../utils/wineTheme';
import { enrichWineWithGemini, readImageAsDataUrl } from '../utils/geminiClient';
import { autoFetchRealBottlePhotos } from '../utils/photoClient';
import { RealPhotoPickerModal } from './RealPhotoPickerModal';
import { RackBottleVisual } from './RackBottleVisual';

type ScanStep = 'capture' | 'review' | 'placement';
type ScanItemStatus = 'queued' | 'analyzing' | 'ready' | 'error';
type PhotoChoice = 'auto' | 'scanned' | 'web' | 'manual';

interface DraftWineFields {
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
  commentaires: string;
  aiDecantingAdvice: string;
  aiStyleNotes: string;
  aiFoodPairings: string[];
  aiEstimationNote: string;
}

interface ScannedItem {
  id: string;
  scannedPhotoUrl: string;
  webPhotoUrl?: string;
  webPhotoDomain?: string;
  manualPhotoUrl?: string;
  manualPhotoSource?: 'manual' | 'web' | 'studio';
  manualPhotoDomain?: string;
  photoChoice: PhotoChoice;
  webPhotoLoading: boolean;
  status: ScanItemStatus;
  errorMessage: string;
  errorStatus?: number;
  aiEnriched: boolean;
  draft: DraftWineFields;
  quantity: number;
  preferredZoneName: string;
  manualLocked: boolean;
  manualSlots: SlotCoord[];
  mergeWithExisting: boolean;
}

const EMPTY_FIELDS: DraftWineFields = {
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
  commentaires: '',
  aiDecantingAdvice: '',
  aiStyleNotes: '',
  aiFoodPairings: [],
  aiEstimationNote: '',
};

const QUICK_QUANTITIES = [1, 2, 3, 6, 12];

interface PhotoScanModalProps {
  open: boolean;
  zones: CellarZone[];
  slots: CellarSlot[];
  winesById: Map<string, Wine>;
  defaultZoneName: string;
  onClose: () => void;
  onConfirmSaveBatch: (entries: BatchSaveEntry[]) => void;
}

function getEffectivePhoto(item: ScannedItem): {
  url: string;
  source: 'manual' | 'web' | 'studio';
  domain?: string;
  isWeb: boolean;
} {
  if (item.photoChoice === 'manual' && item.manualPhotoUrl) {
    return {
      url: item.manualPhotoUrl,
      source: item.manualPhotoSource ?? 'web',
      domain: item.manualPhotoDomain,
      isWeb: item.manualPhotoSource === 'web',
    };
  }
  if ((item.photoChoice === 'auto' || item.photoChoice === 'web') && item.webPhotoUrl) {
    return {
      url: item.webPhotoUrl,
      source: 'web',
      domain: item.webPhotoDomain,
      isWeb: true,
    };
  }
  return {
    url: item.scannedPhotoUrl,
    source: 'manual',
    domain: undefined,
    isWeb: false,
  };
}

function makeTempWine(item: ScannedItem): Wine {
  const millesimeNum = item.draft.millesime.trim()
    ? Math.round(parseFrenchNumber(item.draft.millesime) ?? 0) || null
    : null;
  const degreNum = item.draft.degreAlcool.trim()
    ? parseFrenchNumber(item.draft.degreAlcool)
    : null;
  const effectivePhoto = getEffectivePhoto(item);
  const computedName =
    item.draft.nom.trim() ||
    [item.draft.producteur.trim(), item.draft.cuvee.trim()].filter(Boolean).join(' ') ||
    'Vin sans nom';

  return {
    idVin: `VIN-${Date.now()}-${item.id.slice(-6)}`,
    idContact: '',
    nom: computedName,
    millesime: millesimeNum,
    couleur: item.draft.couleur,
    stock: Math.max(1, Math.round(item.quantity)),
    stockEnCave: 0,
    producteur: item.draft.producteur.trim(),
    pays: item.draft.pays.trim() || 'France',
    region: item.draft.region.trim(),
    appellation: item.draft.appellation.trim(),
    cepages: item.draft.cepages.trim(),
    formatBouteille: item.draft.formatBouteille.trim() || '75 cl',
    classement: '',
    cuvee: item.draft.cuvee.trim(),
    degreAlcool: degreNum,
    reference: '',
    tags: '',
    apogee: item.draft.apogee.trim(),
    tempService: item.draft.tempService.trim(),
    estimation: null,
    note: null,
    commentaires: item.draft.commentaires.trim(),
    idDocument: '',
    idDocumentCouverture: '',
    photoUrl: effectivePhoto.url,
    photoSource: effectivePhoto.source,
    photoSourceDomain: effectivePhoto.domain,
    aiEnriched: item.aiEnriched,
    aiDecantingAdvice: item.draft.aiDecantingAdvice || undefined,
    aiStyleNotes: item.draft.aiStyleNotes || undefined,
    aiFoodPairings: item.draft.aiFoodPairings.length > 0 ? item.draft.aiFoodPairings : undefined,
    aiEstimationNote: item.draft.aiEstimationNote || undefined,
  };
}

function buildMetadataLine(item: ScannedItem): string {
  const parts: string[] = [];
  if (item.draft.millesime) parts.push(item.draft.millesime);
  if (item.draft.appellation) parts.push(item.draft.appellation);
  else if (item.draft.region) parts.push(item.draft.region);
  if (item.draft.couleur) parts.push(item.draft.couleur);
  if (item.draft.degreAlcool) parts.push(`${item.draft.degreAlcool.replace('.', ',')} %`);
  return parts.join(' · ');
}

function formatAllocatedCoords(coords: SlotCoord[]): string {
  if (coords.length === 0) return 'Aucune case sélectionnée';
  const byZone = new Map<string, string[]>();
  for (const s of coords) {
    const list = byZone.get(s.zoneName) ?? [];
    list.push(`L${s.ligne} C${s.colonne}`);
    byZone.set(s.zoneName, list);
  }
  return Array.from(byZone.entries())
    .map(([zone, labels]) => `${zone} · ${labels.join(', ')}`)
    .join(' / ');
}

export function PhotoScanModal({
  open,
  zones,
  slots,
  winesById,
  defaultZoneName,
  onClose,
  onConfirmSaveBatch,
}: PhotoScanModalProps) {
  const [step, setStep] = useState<ScanStep>('capture');
  const [items, setItems] = useState<ScannedItem[]>([]);
  const [activeItemId, setActiveItemId] = useState<string | null>(null);
  const [expandedEditorId, setExpandedEditorId] = useState<string | null>(null);
  const [photoPickerItemId, setPhotoPickerItemId] = useState<string | null>(null);
  const [validatedPlacementIds, setValidatedPlacementIds] = useState<Set<string>>(() => new Set());

  // Camera state
  const [cameraState, setCameraState] = useState<'idle' | 'starting' | 'active' | 'unavailable'>('idle');
  const [cameraError, setCameraError] = useState('');
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [hasMultipleCameras, setHasMultipleCameras] = useState(false);
  const [shutterFlash, setShutterFlash] = useState(false);
  const [readingFiles, setReadingFiles] = useState(false);
  const [globalNotice, setGlobalNotice] = useState('');

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const nativeCamInputRef = useRef<HTMLInputElement | null>(null);
  const analyzeBusyRef = useRef(false);
  const mountedRef = useRef(true);
  const sessionIdRef = useRef(0);

  const winesList = useMemo(() => Array.from(winesById.values()), [winesById]);

  const stopCamera = useCallback(() => {
    const stream = streamRef.current;
    if (stream) {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  // Reset modal state on open / clean up camera on close
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopCamera();
    };
  }, [stopCamera]);

  useEffect(() => {
    if (!open) {
      sessionIdRef.current++;
      stopCamera();
      setCameraState('idle');
      return;
    }
    sessionIdRef.current++;
    setStep('capture');
    setItems([]);
    setActiveItemId(null);
    setExpandedEditorId(null);
    setPhotoPickerItemId(null);
    setValidatedPlacementIds(new Set());
    setCameraError('');
    setGlobalNotice('');
    setReadingFiles(false);
    analyzeBusyRef.current = false;
  }, [open, stopCamera]);

  // Manage live camera stream strictly while open on step === 'capture'
  useEffect(() => {
    if (!open || step !== 'capture') {
      stopCamera();
      setCameraState('idle');
      return;
    }

    let cancelled = false;
    async function startCamera() {
      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function'
      ) {
        if (!cancelled) {
          setCameraState('unavailable');
          setCameraError(
            'La caméra intégrée n’est pas disponible sur cet appareil ou ce navigateur. Utilisez le bouton d’import photo.'
          );
        }
        return;
      }

      setCameraState('starting');
      setCameraError('');
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 1280 },
            height: { ideal: 960 },
          },
          audio: false,
        });
        if (cancelled) {
          for (const t of stream.getTracks()) t.stop();
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setCameraState('active');

        if (navigator.mediaDevices.enumerateDevices) {
          const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
          if (!cancelled) {
            setHasMultipleCameras(devices.filter((d) => d.kind === 'videoinput').length > 1);
          }
        }
      } catch (err) {
        if (cancelled) return;
        setCameraState('unavailable');
        const name = err instanceof Error ? err.name : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setCameraError(
            'Accès à la caméra refusé. Autorisez-la dans le navigateur ou importez directement vos photos d’étiquettes.'
          );
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          setCameraError(
            'Aucune caméra détectée. Vous pouvez importer une ou plusieurs photos depuis vos fichiers.'
          );
        } else {
          setCameraError(
            'La caméra est occupée par une autre application. Utilisez l’import photo ci-dessous.'
          );
        }
      }
    }

    startCamera();
    return () => {
      cancelled = true;
      stopCamera();
    };
  }, [open, step, facingMode, stopCamera]);

  // Helper to fetch official web bottle photo asynchronously without blocking scan queue
  const fetchWebPhotoForItem = useCallback(
    async (itemId: string, sessionSnapshot: number, wineMeta: DraftWineFields, computedName: string) => {
      if (!computedName || computedName === 'Vin sans nom') return;
      setItems((prev) =>
        prev.map((it) => (it.id === itemId ? { ...it, webPhotoLoading: true } : it))
      );
      try {
        const millesimeNum = wineMeta.millesime.trim()
          ? Math.round(parseFrenchNumber(wineMeta.millesime) ?? 0) || null
          : null;
        const results = await autoFetchRealBottlePhotos([
          {
            idVin: itemId,
            nom: computedName,
            producteur: wineMeta.producteur,
            millesime: millesimeNum,
            appellation: wineMeta.appellation,
            region: wineMeta.region,
            couleur: wineMeta.couleur,
          },
        ]);
        if (!mountedRef.current || sessionIdRef.current !== sessionSnapshot) return;
        const first = results[0];
        if (first?.dataUrl) {
          setItems((prev) =>
            prev.map((it) =>
              it.id === itemId
                ? {
                    ...it,
                    webPhotoLoading: false,
                    webPhotoUrl: first.dataUrl,
                    webPhotoDomain: first.sourceDomain || undefined,
                  }
                : it
            )
          );
          return;
        }
      } catch {
        // Silent fallback: keep scanned label photo
      }
      if (!mountedRef.current || sessionIdRef.current !== sessionSnapshot) return;
      setItems((prev) =>
        prev.map((it) => (it.id === itemId ? { ...it, webPhotoLoading: false } : it))
      );
    },
    []
  );

  // Sequential queue processor (1 Gemini vision call at a time to protect Free Tier quota)
  useEffect(() => {
    if (!open || analyzeBusyRef.current) return;
    const nextQueued = items.find((it) => it.status === 'queued');
    if (!nextQueued) return;

    analyzeBusyRef.current = true;
    const sessionSnapshot = sessionIdRef.current;
    const itemId = nextQueued.id;
    const imageUrl = nextQueued.scannedPhotoUrl;

    setItems((prev) =>
      prev.map((it) =>
        it.id === itemId ? { ...it, status: 'analyzing', errorMessage: '', errorStatus: undefined } : it
      )
    );

    (async () => {
      try {
        const res = await enrichWineWithGemini({ imageDataUrl: imageUrl });
        if (!mountedRef.current || sessionIdRef.current !== sessionSnapshot) return;

        const computedName =
          [res.producer, res.cuvee].filter(Boolean).join(' ').trim() ||
          res.appellation ||
          '';

        const updatedDraft: DraftWineFields = {
          nom: computedName,
          producteur: res.producer || '',
          cuvee: res.cuvee || '',
          couleur: WINE_COLORS.includes(res.color) ? res.color : 'Rouge',
          millesime: res.vintage ? String(res.vintage) : '',
          pays: res.country || 'France',
          region: res.region || '',
          appellation: res.appellation || '',
          cepages: res.grapes || '',
          formatBouteille: '75 cl',
          degreAlcool: res.alcohol || '',
          apogee: res.drink_window || '',
          tempService: res.serving_temp || '',
          commentaires: res.style_notes || '',
          aiDecantingAdvice: res.decanting_advice || '',
          aiStyleNotes: res.style_notes || '',
          aiFoodPairings: Array.isArray(res.food_pairings) ? res.food_pairings : [],
          aiEstimationNote: res.estimation_note || '',
        };

        setItems((prev) =>
          prev.map((it) =>
            it.id === itemId
              ? {
                  ...it,
                  status: computedName ? 'ready' : 'error',
                  errorMessage: computedName
                    ? ''
                    : 'Étiquette difficile à lire : complétez le nom ou reprenez la photo.',
                  aiEnriched: Boolean(computedName),
                  draft: {
                    ...updatedDraft,
                    nom: it.draft.nom.trim() || updatedDraft.nom,
                  },
                }
              : it
          )
        );

        if (computedName) {
          void fetchWebPhotoForItem(itemId, sessionSnapshot, updatedDraft, computedName);
        }
      } catch (err) {
        if (!mountedRef.current || sessionIdRef.current !== sessionSnapshot) return;
        const status =
          typeof (err as { status?: unknown })?.status === 'number'
            ? (err as { status: number }).status
            : undefined;
        const msg =
          status === 429
            ? 'Quota IA temporairement atteint (réessayez dans quelques secondes ou saisissez le nom).'
            : err instanceof Error
              ? err.message
              : 'Impossible d’analyser cette étiquette.';
        setItems((prev) =>
          prev.map((it) =>
            it.id === itemId
              ? { ...it, status: 'error', errorMessage: msg, errorStatus: status }
              : it
          )
        );
      } finally {
        analyzeBusyRef.current = false;
      }
    })();
  }, [open, items, fetchWebPhotoForItem]);

  // Add one or more compressed label images to the scan queue
  const enqueueDataUrls = useCallback(
    (urls: string[], autoAdvanceIfReview: boolean) => {
      if (urls.length === 0) return;
      const now = Date.now();
      const newItems: ScannedItem[] = urls.map((url, idx) => ({
        id: `scan-${now}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
        scannedPhotoUrl: url,
        photoChoice: 'auto',
        webPhotoLoading: false,
        status: 'queued',
        errorMessage: '',
        aiEnriched: false,
        draft: { ...EMPTY_FIELDS },
        quantity: 1,
        preferredZoneName: defaultZoneName || zones[0]?.nom || '',
        manualLocked: false,
        manualSlots: [],
        mergeWithExisting: true,
      }));
      setItems((prev) => [...prev, ...newItems]);
      setActiveItemId((prev) => prev || newItems[0].id);
      if (autoAdvanceIfReview) {
        setStep('review');
      } else if (urls.length === 1) {
        setGlobalNotice('Photo ajoutée — analyse en cours.');
        window.setTimeout(() => {
          setGlobalNotice((curr) => (curr === 'Photo ajoutée — analyse en cours.' ? '' : curr));
        }, 2200);
      } else {
        setGlobalNotice(`${urls.length} photos ajoutées à la file d’analyse.`);
        window.setTimeout(() => {
          setGlobalNotice('');
        }, 2600);
      }
    },
    [defaultZoneName, zones]
  );

  const handleCaptureFrame = () => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) return;
    const maxDim = 1280;
    const scale = Math.min(1, maxDim / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.86);

    setShutterFlash(true);
    window.setTimeout(() => setShutterFlash(false), 160);
    enqueueDataUrls([dataUrl], false);
  };

  const handleFilesSelected = async (
    e: React.ChangeEvent<HTMLInputElement>,
    fromFallbackOrGallery: boolean
  ) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (files.length === 0) return;

    setReadingFiles(true);
    setGlobalNotice('');
    try {
      const urls = await Promise.all(files.map((file) => readImageAsDataUrl(file, 1280)));
      const valid = urls.filter((u) => u.startsWith('data:image/'));
      if (valid.length === 0) {
        setGlobalNotice('Format d’image non reconnu. Choisissez des photos JPEG, PNG ou WebP.');
        return;
      }
      const shouldAdvance = fromFallbackOrGallery && (cameraState !== 'active' || step === 'review');
      enqueueDataUrls(valid, shouldAdvance);
    } catch {
      setGlobalNotice('Impossible de lire une des images sélectionnées.');
    } finally {
      setReadingFiles(false);
    }
  };

  const updateItem = useCallback((itemId: string, updater: (prev: ScannedItem) => ScannedItem) => {
    setItems((prev) => prev.map((it) => (it.id === itemId ? updater(it) : it)));
  }, []);

  const handleRemoveItem = (itemId: string) => {
    setItems((prev) => {
      const next = prev.filter((it) => it.id !== itemId);
      if (activeItemId === itemId) {
        setActiveItemId(next[0]?.id ?? null);
      }
      if (expandedEditorId === itemId) {
        setExpandedEditorId(null);
      }
      if (next.length === 0) {
        setStep('capture');
      }
      return next;
    });
  };

  const handleRetryAnalyze = (itemId: string) => {
    updateItem(itemId, (it) => ({
      ...it,
      status: 'queued',
      errorMessage: '',
      errorStatus: undefined,
    }));
  };

  const handleSetQuantity = (itemId: string, nextQty: number) => {
    const clamped = Math.max(1, Math.min(99, Math.round(nextQty)));
    updateItem(itemId, (it) => {
      // If manually locked and shrunk, trim excess slots; if expanded, unlock to re-group cleanly
      const keepManual = it.manualLocked && clamped <= it.manualSlots.length;
      return {
        ...it,
        quantity: clamped,
        manualLocked: keepManual,
        manualSlots: keepManual ? it.manualSlots.slice(0, clamped) : [],
      };
    });
    setValidatedPlacementIds((prev) => {
      if (!prev.has(itemId)) return prev;
      const next = new Set(prev);
      next.delete(itemId);
      return next;
    });
  };

  // Duplicate detection per scanned item against current cellar
  const duplicatesByItemId = useMemo(() => {
    const map = new Map<string, Wine | null>();
    for (const it of items) {
      const name = it.draft.nom.trim();
      if (!name) {
        map.set(it.id, null);
        continue;
      }
      const millesimeNum = it.draft.millesime.trim()
        ? Math.round(parseFrenchNumber(it.draft.millesime) ?? 0) || null
        : null;
      const dup = findDuplicateWine(winesList, {
        idVin: '',
        nom: name,
        millesime: millesimeNum,
        couleur: it.draft.couleur,
        formatBouteille: it.draft.formatBouteille || '75 cl',
      });
      map.set(it.id, dup);
    }
    return map;
  }, [items, winesList]);

  // Live non-overlapping batch slot allocation
  const allocations = useMemo(() => {
    return allocateBatchSlots(
      zones,
      slots,
      items.map((it) => ({
        id: it.id,
        quantity: it.quantity,
        preferredZoneName: it.preferredZoneName,
        manualLocked: it.manualLocked,
        manualSlots: it.manualSlots,
      })),
      defaultZoneName
    );
  }, [zones, slots, items, defaultZoneName]);

  const activeItem = useMemo(
    () => items.find((it) => it.id === activeItemId) ?? items[0] ?? null,
    [items, activeItemId]
  );
  const activeAllocation = activeItem ? allocations.get(activeItem.id) ?? null : null;
  const activeZoneName =
    activeItem?.preferredZoneName ||
    activeAllocation?.zoneName ||
    defaultZoneName ||
    zones[0]?.nom ||
    '';
  const activeZone = useMemo(
    () => zones.find((z) => z.nom === activeZoneName) ?? zones[0] ?? null,
    [zones, activeZoneName]
  );

  // Maps for mini-rack rendering
  const existingOccupiedMap = useMemo(() => {
    const map = new Map<string, CellarSlot>();
    for (const s of slots) {
      map.set(batchSlotKey(s), s);
    }
    return map;
  }, [slots]);

  const batchClaimedMap = useMemo(() => {
    const map = new Map<string, { itemId: string; orderIndex: number; label: string }>();
    items.forEach((it, idx) => {
      const alloc = allocations.get(it.id);
      if (!alloc) return;
      for (const s of alloc.slots) {
        map.set(batchSlotKey(s), {
          itemId: it.id,
          orderIndex: idx + 1,
          label: it.draft.nom.trim() || `Vin ${idx + 1}`,
        });
      }
    });
    return map;
  }, [items, allocations]);

  const handleToggleRackSlot = (coord: SlotCoord) => {
    if (!activeItem) return;
    const key = batchSlotKey(coord);
    if (existingOccupiedMap.has(key)) return;
    const claimed = batchClaimedMap.get(key);
    if (claimed && claimed.itemId !== activeItem.id) return;

    const currentAllocated = activeAllocation?.slots ?? [];
    const exists = currentAllocated.some((s) => batchSlotKey(s) === key);

    let nextManual: SlotCoord[];
    if (exists) {
      nextManual = currentAllocated.filter((s) => batchSlotKey(s) !== key);
    } else if (currentAllocated.length < activeItem.quantity) {
      nextManual = [...currentAllocated, coord];
    } else {
      // Replace the oldest selected slot so toggling a new slot stays fluid
      nextManual = [...currentAllocated.slice(1), coord];
    }

    updateItem(activeItem.id, (it) => ({
      ...it,
      manualLocked: true,
      manualSlots: nextManual,
    }));
    setValidatedPlacementIds((prev) => {
      if (!prev.has(activeItem.id)) return prev;
      const next = new Set(prev);
      next.delete(activeItem.id);
      return next;
    });
  };

  const handleChangeActiveZone = (zoneName: string) => {
    if (!activeItem) return;
    updateItem(activeItem.id, (it) => ({
      ...it,
      preferredZoneName: zoneName,
      manualLocked: false,
      manualSlots: [],
    }));
    setValidatedPlacementIds((prev) => {
      if (!prev.has(activeItem.id)) return prev;
      const next = new Set(prev);
      next.delete(activeItem.id);
      return next;
    });
  };

  const handleResetAutoPlacement = (itemId: string) => {
    updateItem(itemId, (it) => ({
      ...it,
      manualLocked: false,
      manualSlots: [],
    }));
    setValidatedPlacementIds((prev) => {
      if (!prev.has(itemId)) return prev;
      const next = new Set(prev);
      next.delete(itemId);
      return next;
    });
  };

  const handleValidateActivePlacement = () => {
    if (!activeItem) return;
    const nextValidated = new Set(validatedPlacementIds);
    nextValidated.add(activeItem.id);
    setValidatedPlacementIds(nextValidated);
    const nextUnvalidated = items.find((it) => !nextValidated.has(it.id));
    if (nextUnvalidated) {
      setActiveItemId(nextUnvalidated.id);
    }
  };

  // Totals & readiness
  const totalBottles = useMemo(
    () => items.reduce((sum, it) => sum + Math.max(1, Math.round(it.quantity)), 0),
    [items]
  );
  const totalOverflow = useMemo(() => {
    let overflow = 0;
    for (const it of items) {
      overflow += allocations.get(it.id)?.overflowCount ?? 0;
    }
    return overflow;
  }, [items, allocations]);
  const analyzingCount = useMemo(
    () => items.filter((it) => it.status === 'queued' || it.status === 'analyzing').length,
    [items]
  );
  const missingNameCount = useMemo(
    () => items.filter((it) => it.status !== 'queued' && it.status !== 'analyzing' && !it.draft.nom.trim()).length,
    [items]
  );
  const canConfirmSave = items.length > 0 && analyzingCount === 0 && missingNameCount === 0;

  const handleConfirmAll = () => {
    if (!canConfirmSave) return;
    const entries: BatchSaveEntry[] = items.map((it) => {
      const alloc = allocations.get(it.id);
      const dup = duplicatesByItemId.get(it.id) ?? null;
      return {
        wine: makeTempWine(it),
        selectedSlots: alloc?.slots ?? [],
        existingWineId: dup && it.mergeWithExisting ? dup.idVin : undefined,
      };
    });
    stopCamera();
    onConfirmSaveBatch(entries);
  };

  const photoPickerItem = useMemo(
    () => items.find((it) => it.id === photoPickerItemId) ?? null,
    [items, photoPickerItemId]
  );
  const photoPickerWine = useMemo(
    () => (photoPickerItem ? makeTempWine(photoPickerItem) : null),
    [photoPickerItem]
  );

  if (!open) return null;

  const renderQuickEditor = (item: ScannedItem) => (
    <div className="mt-3 pt-3 border-t border-cellar-border-soft space-y-3">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <div className="sm:col-span-2">
          <label
            htmlFor={`scan-nom-${item.id}`}
            className="block text-[11px] font-medium text-cellar-muted mb-1"
          >
            Nom du vin *
          </label>
          <input
            id={`scan-nom-${item.id}`}
            type="text"
            value={item.draft.nom}
            onChange={(e) =>
              updateItem(item.id, (it) => ({
                ...it,
                draft: { ...it.draft, nom: e.target.value },
              }))
            }
            placeholder="Ex : Château Margaux"
            className="w-full min-h-[40px] px-3 rounded-xl bg-cellar-input border border-cellar-border text-sm text-cellar-text placeholder:text-cellar-muted focus:outline-none focus:border-cellar-gold"
          />
        </div>
        <div>
          <label
            htmlFor={`scan-prod-${item.id}`}
            className="block text-[11px] font-medium text-cellar-muted mb-1"
          >
            Domaine / Producteur
          </label>
          <input
            id={`scan-prod-${item.id}`}
            type="text"
            value={item.draft.producteur}
            onChange={(e) =>
              updateItem(item.id, (it) => ({
                ...it,
                draft: { ...it.draft, producteur: e.target.value },
              }))
            }
            className="w-full min-h-[40px] px-3 rounded-xl bg-cellar-input border border-cellar-border text-sm text-cellar-text focus:outline-none focus:border-cellar-gold"
          />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label
              htmlFor={`scan-mil-${item.id}`}
              className="block text-[11px] font-medium text-cellar-muted mb-1"
            >
              Millésime
            </label>
            <input
              id={`scan-mil-${item.id}`}
              type="text"
              inputMode="numeric"
              value={item.draft.millesime}
              onChange={(e) =>
                updateItem(item.id, (it) => ({
                  ...it,
                  draft: { ...it.draft, millesime: e.target.value },
                }))
              }
              placeholder="2019"
              className="w-full min-h-[40px] px-3 rounded-xl bg-cellar-input border border-cellar-border text-sm text-cellar-text tabular-nums focus:outline-none focus:border-cellar-gold"
            />
          </div>
          <div>
            <label
              htmlFor={`scan-col-${item.id}`}
              className="block text-[11px] font-medium text-cellar-muted mb-1"
            >
              Couleur
            </label>
            <select
              id={`scan-col-${item.id}`}
              value={item.draft.couleur}
              onChange={(e) =>
                updateItem(item.id, (it) => ({
                  ...it,
                  draft: { ...it.draft, couleur: e.target.value as WineColor },
                }))
              }
              className="w-full min-h-[40px] px-2.5 rounded-xl bg-cellar-input border border-cellar-border text-sm text-cellar-text focus:outline-none focus:border-cellar-gold"
            >
              {WINE_COLORS.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div>
          <label
            htmlFor={`scan-app-${item.id}`}
            className="block text-[11px] font-medium text-cellar-muted mb-1"
          >
            Appellation
          </label>
          <input
            id={`scan-app-${item.id}`}
            type="text"
            value={item.draft.appellation}
            onChange={(e) =>
              updateItem(item.id, (it) => ({
                ...it,
                draft: { ...it.draft, appellation: e.target.value },
              }))
            }
            className="w-full min-h-[40px] px-3 rounded-xl bg-cellar-input border border-cellar-border text-sm text-cellar-text focus:outline-none focus:border-cellar-gold"
          />
        </div>
        <div>
          <label
            htmlFor={`scan-reg-${item.id}`}
            className="block text-[11px] font-medium text-cellar-muted mb-1"
          >
            Région
          </label>
          <input
            id={`scan-reg-${item.id}`}
            type="text"
            value={item.draft.region}
            onChange={(e) =>
              updateItem(item.id, (it) => ({
                ...it,
                draft: { ...it.draft, region: e.target.value },
              }))
            }
            className="w-full min-h-[40px] px-3 rounded-xl bg-cellar-input border border-cellar-border text-sm text-cellar-text focus:outline-none focus:border-cellar-gold"
          />
        </div>
        <div>
          <label
            htmlFor={`scan-apo-${item.id}`}
            className="block text-[11px] font-medium text-cellar-muted mb-1"
          >
            Apogée
          </label>
          <input
            id={`scan-apo-${item.id}`}
            type="text"
            value={item.draft.apogee}
            onChange={(e) =>
              updateItem(item.id, (it) => ({
                ...it,
                draft: { ...it.draft, apogee: e.target.value },
              }))
            }
            placeholder="2026 - 2036"
            className="w-full min-h-[40px] px-3 rounded-xl bg-cellar-input border border-cellar-border text-sm text-cellar-text focus:outline-none focus:border-cellar-gold"
          />
        </div>
        <div>
          <label
            htmlFor={`scan-alc-${item.id}`}
            className="block text-[11px] font-medium text-cellar-muted mb-1"
          >
            Alcool (%)
          </label>
          <input
            id={`scan-alc-${item.id}`}
            type="text"
            value={item.draft.degreAlcool}
            onChange={(e) =>
              updateItem(item.id, (it) => ({
                ...it,
                draft: { ...it.draft, degreAlcool: e.target.value },
              }))
            }
            placeholder="13,5"
            className="w-full min-h-[40px] px-3 rounded-xl bg-cellar-input border border-cellar-border text-sm text-cellar-text tabular-nums focus:outline-none focus:border-cellar-gold"
          />
        </div>
      </div>

      {/* Photo source controls */}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        {item.webPhotoUrl && (
          <button
            type="button"
            onClick={() =>
              updateItem(item.id, (it) => ({
                ...it,
                photoChoice: getEffectivePhoto(it).isWeb ? 'scanned' : 'web',
              }))
            }
            className="min-h-[36px] px-3 rounded-full border border-cellar-border bg-cellar-elevated hover:border-cellar-gold/55 text-xs font-medium text-cellar-text transition-colors whitespace-nowrap cursor-pointer"
          >
            {getEffectivePhoto(item).isWeb ? 'Garder ma photo d’étiquette' : 'Utiliser la photo officielle'}
          </button>
        )}
        <button
          type="button"
          onClick={() => setPhotoPickerItemId(item.id)}
          className="min-h-[36px] px-3 rounded-full border border-cellar-border bg-cellar-surface hover:border-cellar-gold/55 text-xs font-medium text-cellar-gold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
        >
          <ImagePlus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          Choisir une autre photo
        </button>
      </div>
    </div>
  );

  const renderMiniRack = () => {
    if (!activeZone || !activeItem) {
      return (
        <div className="rounded-2xl border border-cellar-border bg-cellar-elevated p-5 text-sm text-cellar-muted">
          Aucun casier configuré : vos bouteilles seront enregistrées dans « Bouteilles à placer ».
        </div>
      );
    }

    const activeCount = activeAllocation?.slots.length ?? 0;
    const targetQty = activeItem.quantity;
    const overflow = activeAllocation?.overflowCount ?? 0;

    return (
      <div className="space-y-3" data-testid="scan-mini-rack">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs font-medium text-cellar-text inline-flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5 text-cellar-gold shrink-0" aria-hidden="true" />
              <span className="truncate">
                Emplacements pré-sélectionnés — {activeZone.nom}
              </span>
            </p>
            <p className="text-xs text-cellar-muted mt-0.5 tabular-nums">
              {activeCount} / {targetQty} placée{activeCount > 1 ? 's' : ''}
              {activeAllocation?.label && !/^L\d+\s*C\d+$/i.test(activeAllocation.label.trim())
                ? ` · ${activeAllocation.label}`
                : ''}
            </p>
          </div>
          {activeItem.manualLocked && (
            <button
              type="button"
              onClick={() => handleResetAutoPlacement(activeItem.id)}
              className="min-h-[36px] px-3 rounded-full border border-cellar-border bg-cellar-surface hover:border-cellar-gold/55 text-xs font-medium text-cellar-gold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <RotateCcw className="w-3 h-3 shrink-0" aria-hidden="true" />
              Auto-grouper
            </button>
          )}
        </div>

        {/* Exact reserved slot coordinates readout */}
        <div
          data-testid="scan-selected-coords"
          className="rounded-xl border border-cellar-gold/35 bg-cellar-gold/8 px-3.5 py-2 flex flex-wrap items-center justify-between gap-2"
        >
          <span className="text-xs font-mono text-cellar-gold tabular-nums">
            {formatAllocatedCoords(activeAllocation?.slots ?? [])}
          </span>
          <span className="text-[11px] text-cellar-muted">
            Touchez une case pour ajuster
          </span>
        </div>

        {/* Zone selector tabs */}
        {zones.length > 1 && (
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            {zones.map((z) => {
              const isSelected = z.nom === activeZone.nom;
              return (
                <button
                  key={z.id}
                  type="button"
                  onClick={() => handleChangeActiveZone(z.nom)}
                  className={`min-h-[36px] px-3 rounded-full text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isSelected
                      ? 'bg-cellar-gold/15 text-cellar-gold border border-cellar-gold/60'
                      : 'bg-cellar-elevated text-cellar-secondary border border-transparent hover:border-cellar-border'
                  }`}
                >
                  {z.nom}
                </button>
              );
            })}
          </div>
        )}

        {/* 3D smoked-oak cabinet preview */}
        <div className="rack-cabinet rounded-2xl p-3 sm:p-4 overflow-x-auto">
          <div className="rack-led-bar h-[2px] w-full rounded-full mb-3" />
          <div className="space-y-1.5 min-w-[240px]">
            {Array.from({ length: activeZone.lignes }).map((_, rIdx) => {
              const ligne = rIdx + 1;
              return (
                <div key={ligne}>
                  <div
                    className="grid gap-1.5"
                    style={{
                      gridTemplateColumns: `repeat(${activeZone.colonnes}, minmax(0, 1fr))`,
                    }}
                  >
                    {Array.from({ length: activeZone.colonnes }).map((__, cIdx) => {
                      const colonne = cIdx + 1;
                      const coord: SlotCoord = { zoneName: activeZone.nom, ligne, colonne };
                      const key = batchSlotKey(coord);
                      const occupied = existingOccupiedMap.get(key);
                      const occupiedWine = occupied ? winesById.get(occupied.idVin) : undefined;
                      const claimed = batchClaimedMap.get(key);
                      const isActiveSelected = claimed?.itemId === activeItem.id;
                      const isOtherBatchSelected = Boolean(claimed && claimed.itemId !== activeItem.id);

                      if (occupied) {
                        return (
                          <div
                            key={key}
                            title={`Occupé : ${occupied.nomDuVin}${occupied.millesime ? ` ${occupied.millesime}` : ''} (L${ligne} C${colonne})`}
                            className="rack-cubby aspect-square flex items-center justify-center opacity-50 cursor-not-allowed"
                          >
                            <div className="rack-cubby-cavity" />
                            <div className="relative z-10 w-[72%] h-[72%] flex items-center justify-center">
                              <RackBottleVisual
                                color={occupiedWine?.couleur ?? 'Rouge'}
                                millesime={occupied.millesime}
                                size="compact"
                                dimmed
                              />
                            </div>
                          </div>
                        );
                      }

                      if (isOtherBatchSelected && claimed) {
                        return (
                          <div
                            key={key}
                            title={`Réservé pour ${claimed.label} (L${ligne} C${colonne})`}
                            data-testid="rack-slot-other-batch"
                            className="rack-cubby aspect-square flex items-center justify-center border border-[#dfb976]/45 bg-[#dfb976]/12 cursor-not-allowed"
                          >
                            <div className="rack-cubby-cavity" />
                            <span className="relative z-10 w-6 h-6 rounded-full border border-[#dfb976]/60 bg-[#1a1512]/90 text-[11px] font-semibold text-[#ebd09b] flex items-center justify-center tabular-nums">
                              {claimed.orderIndex}
                            </span>
                          </div>
                        );
                      }

                      return (
                        <button
                          key={key}
                          type="button"
                          onClick={() => handleToggleRackSlot(coord)}
                          aria-pressed={isActiveSelected}
                          aria-label={`Case L${ligne} C${colonne}${isActiveSelected ? ' sélectionnée' : ' libre'}`}
                          data-testid={isActiveSelected ? 'rack-slot-active' : 'rack-slot-free'}
                          className={`aspect-square flex items-center justify-center cursor-pointer transition-transform active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#dfb976] ${
                            isActiveSelected ? 'rack-cubby-active' : 'rack-cubby rack-cubby-empty'
                          }`}
                        >
                          <div className="rack-cubby-cavity" />
                          {isActiveSelected ? (
                            <span className="relative z-10 w-6 h-6 rounded-full bg-[#dfb976] text-[#14110e] flex items-center justify-center">
                              <Check className="w-3.5 h-3.5 stroke-[2.5]" aria-hidden="true" />
                            </span>
                          ) : (
                            <span className="relative z-10 text-[9px] text-[#8f8273] tabular-nums">
                              {ligne}.{colonne}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                  <div className="rack-shelf-ledge" />
                </div>
              );
            })}
          </div>
        </div>

        {overflow > 0 && (
          <p className="text-xs text-cellar-gold flex items-center gap-1.5">
            <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>
              {overflow} bouteille{overflow > 1 ? 's' : ''} en surplus sera ajoutée dans « Bouteilles à placer ».
            </span>
          </p>
        )}

        {items.length > 1 && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <p className="text-[11px] text-cellar-muted">
              Les pastilles dorées numérotées indiquent les places déjà réservées pour les autres vins du lot.
            </p>
            <button
              type="button"
              onClick={handleValidateActivePlacement}
              data-testid="scan-validate-single-placement"
              className={`min-h-[36px] px-3.5 rounded-full text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                validatedPlacementIds.has(activeItem.id)
                  ? 'border border-cellar-gold/50 bg-cellar-gold/12 text-cellar-gold'
                  : 'border border-cellar-gold bg-cellar-gold/20 hover:bg-cellar-gold/30 text-cellar-gold'
              }`}
            >
              <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>
                {validatedPlacementIds.has(activeItem.id)
                  ? 'Emplacement validé'
                  : 'Valider cet emplacement'}
              </span>
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="scan-modal-title"
    >
      {/* Hidden inputs for gallery multi-select & native mobile camera fallback */}
      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        data-testid="scan-gallery-input"
        onChange={(e) => handleFilesSelected(e, true)}
      />
      <input
        ref={nativeCamInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        data-testid="scan-native-camera-input"
        onChange={(e) => handleFilesSelected(e, true)}
      />

      <div
        className={`w-full ${
          step === 'capture' ? 'sm:max-w-2xl' : 'sm:max-w-2xl lg:max-w-5xl'
        } max-h-[94dvh] sm:max-h-[90vh] bg-cellar-surface border-t sm:border border-cellar-border rounded-t-3xl sm:rounded-3xl flex flex-col overflow-hidden text-cellar-text shadow-2xl transition-all`}
      >
        {/* Top Header */}
        <div className="flex items-center justify-between gap-3 px-4 sm:px-6 py-4 border-b border-cellar-border-soft shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            {step !== 'capture' && (
              <button
                type="button"
                onClick={() => setStep(step === 'placement' ? 'review' : 'capture')}
                aria-label="Étape précédente"
                className="min-h-[40px] min-w-[40px] rounded-full border border-cellar-border bg-cellar-elevated hover:border-cellar-gold/50 inline-flex items-center justify-center text-cellar-secondary cursor-pointer shrink-0"
              >
                <ArrowLeft className="w-4 h-4" aria-hidden="true" />
              </button>
            )}
            <div className="min-w-0">
              <h2
                id="scan-modal-title"
                className="font-serif text-xl sm:text-2xl font-medium tracking-tight text-cellar-text truncate"
              >
                {step === 'capture'
                  ? 'Scanner une étiquette'
                  : step === 'review'
                    ? items.length > 1
                      ? `Scan de livraison (${items.length} vins)`
                      : 'Vérifier la fiche'
                    : 'Emplacements en cave'}
              </h2>
              <p className="text-xs text-cellar-muted truncate">
                {step === 'capture'
                  ? 'Photographiez une ou plusieurs bouteilles à la suite'
                  : step === 'review'
                    ? analyzingCount > 0
                      ? `Analyse IA en cours (${analyzingCount} restante${analyzingCount > 1 ? 's' : ''})…`
                      : `${totalBottles} bouteille${totalBottles > 1 ? 's' : ''} prête${totalBottles > 1 ? 's' : ''} à placer`
                    : items.length > 1
                      ? `${totalBottles} bouteilles · sans chevauchement`
                      : `${totalBottles} bouteille${totalBottles > 1 ? 's' : ''} · ajustez ou validez`}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            aria-label="Fermer le scanner"
            className="min-h-[44px] min-w-[44px] rounded-full hover:bg-cellar-elevated text-cellar-muted hover:text-cellar-text inline-flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 sm:py-5">
          {/* STEP 1: CAPTURE */}
          {step === 'capture' && (
            <div className="space-y-4">
              {/* Viewfinder / fallback container */}
              <div
                className={`relative rounded-2xl overflow-hidden bg-[#0a0c0f] border border-cellar-border w-full flex items-center justify-center ${
                  cameraState === 'active' || cameraState === 'starting'
                    ? 'aspect-[4/3] sm:aspect-[16/10] max-h-[52dvh]'
                    : 'min-h-[290px] py-6 sm:py-10'
                }`}
              >
                {cameraState === 'active' || cameraState === 'starting' ? (
                  <>
                    <video
                      ref={videoRef}
                      playsInline
                      muted
                      autoPlay
                      className="w-full h-full object-cover"
                    />
                    {/* Gold framing corner brackets */}
                    <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-8 sm:p-12">
                      <div className="relative w-full max-w-[260px] h-full max-h-[300px]">
                        <span className="absolute top-0 left-0 w-7 h-7 border-t-2 border-l-2 border-[#dfb976] rounded-tl-lg" />
                        <span className="absolute top-0 right-0 w-7 h-7 border-t-2 border-r-2 border-[#dfb976] rounded-tr-lg" />
                        <span className="absolute bottom-0 left-0 w-7 h-7 border-b-2 border-l-2 border-[#dfb976] rounded-bl-lg" />
                        <span className="absolute bottom-0 right-0 w-7 h-7 border-b-2 border-r-2 border-[#dfb976] rounded-br-lg" />
                      </div>
                    </div>
                    <div className="pointer-events-none absolute top-3 inset-x-3 flex justify-center">
                      <span className="px-3 py-1 rounded-full bg-black/55 text-[#f5f6f8] text-xs font-medium">
                        {cameraState === 'starting'
                          ? 'Activation de la caméra…'
                          : 'Cadrez l’étiquette du vin'}
                      </span>
                    </div>
                    {hasMultipleCameras && cameraState === 'active' && (
                      <button
                        type="button"
                        onClick={() =>
                          setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))
                        }
                        aria-label="Changer de caméra"
                        className="absolute top-3 right-3 min-h-[44px] min-w-[44px] rounded-full bg-black/55 hover:bg-black/75 text-[#f5f6f8] inline-flex items-center justify-center cursor-pointer"
                      >
                        <SwitchCamera className="w-5 h-5" aria-hidden="true" />
                      </button>
                    )}
                    {shutterFlash && (
                      <div className="pointer-events-none absolute inset-0 bg-white/65 transition-opacity" />
                    )}
                  </>
                ) : (
                  <div className="p-6 text-center max-w-md space-y-4">
                    <div className="w-12 h-12 mx-auto rounded-full border border-[#dfb976]/40 bg-[#dfb976]/10 text-[#dfb976] flex items-center justify-center">
                      <Camera className="w-5 h-5" aria-hidden="true" />
                    </div>
                    <div className="space-y-1.5">
                      <p className="text-sm font-medium text-[#f5f6f8]">
                        {cameraError || 'Importez ou photographiez vos étiquettes'}
                      </p>
                      <p className="text-xs text-[#9aa3b2]">
                        Vous pouvez sélectionner plusieurs photos en une seule fois pour enregistrer tout un carton.
                      </p>
                    </div>
                    <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-1">
                      <button
                        type="button"
                        onClick={() => nativeCamInputRef.current?.click()}
                        className="w-full sm:w-auto min-h-[44px] px-5 rounded-full bg-cellar-bordeaux hover:bg-cellar-bordeaux-hover text-xs font-medium text-[#fffaf5] inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
                      >
                        <Camera className="w-4 h-4 shrink-0" aria-hidden="true" />
                        Prendre une photo
                      </button>
                      <button
                        type="button"
                        onClick={() => galleryInputRef.current?.click()}
                        className="w-full sm:w-auto min-h-[44px] px-5 rounded-full border border-[#dfb976]/55 bg-transparent hover:bg-[#dfb976]/10 text-xs font-medium text-[#ebd09b] inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
                      >
                        <ImagePlus className="w-4 h-4 shrink-0" aria-hidden="true" />
                        Importer photo(s)
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Camera controls bar when live camera is active */}
              {cameraState === 'active' && (
                <div className="flex items-center justify-between gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => galleryInputRef.current?.click()}
                    disabled={readingFiles}
                    className="min-h-[44px] px-4 rounded-full border border-cellar-border bg-cellar-elevated hover:border-cellar-gold/55 text-xs font-medium text-cellar-text inline-flex items-center gap-2 whitespace-nowrap cursor-pointer disabled:opacity-50"
                  >
                    <ImagePlus className="w-4 h-4 text-cellar-gold shrink-0" aria-hidden="true" />
                    <span className="hidden sm:inline">Importer photo(s)</span>
                    <span className="sm:hidden">Galerie</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleCaptureFrame}
                    aria-label="Prendre la photo de l’étiquette"
                    className="w-16 h-16 rounded-full bg-cellar-bordeaux hover:bg-cellar-bordeaux-hover border-4 border-cellar-gold/75 flex items-center justify-center active:scale-95 transition-transform cursor-pointer shrink-0"
                  >
                    <Camera className="w-6 h-6 text-[#fffaf5]" aria-hidden="true" />
                  </button>

                  <button
                    type="button"
                    onClick={() => nativeCamInputRef.current?.click()}
                    disabled={readingFiles}
                    className="min-h-[44px] px-4 rounded-full border border-cellar-border bg-cellar-surface hover:border-cellar-gold/55 text-xs font-medium text-cellar-secondary inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50"
                  >
                    <span className="hidden sm:inline">Appareil natif</span>
                    <span className="sm:hidden">Natif</span>
                  </button>
                </div>
              )}

              {globalNotice && (
                <p className="text-xs text-center text-cellar-gold">{globalNotice}</p>
              )}

              {/* Live thumbnail queue strip */}
              {items.length > 0 && (
                <div className="pt-3 border-t border-cellar-border-soft space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-cellar-secondary tabular-nums">
                      {items.length} étiquette{items.length > 1 ? 's' : ''} scannée{items.length > 1 ? 's' : ''}
                    </span>
                    <span className="text-[11px] text-cellar-muted">
                      {analyzingCount > 0 ? 'Analyse en arrière-plan…' : 'Prêt à vérifier'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2.5 overflow-x-auto pb-1">
                    {items.map((it) => (
                      <div
                        key={it.id}
                        className="relative w-16 h-20 rounded-xl overflow-hidden border border-cellar-border bg-cellar-elevated shrink-0"
                      >
                        <img
                          src={it.scannedPhotoUrl}
                          alt={it.draft.nom || 'Étiquette scannée'}
                          className="w-full h-full object-cover"
                        />
                        <button
                          type="button"
                          onClick={() => handleRemoveItem(it.id)}
                          aria-label="Retirer cette photo"
                          className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/75 text-white inline-flex items-center justify-center cursor-pointer"
                        >
                          <X className="w-3 h-3" aria-hidden="true" />
                        </button>
                        <div className="absolute bottom-0 inset-x-0 bg-black/70 px-1 py-0.5 flex items-center justify-center">
                          {it.status === 'analyzing' || it.status === 'queued' ? (
                            <Loader2 className="w-3 h-3 text-[#dfb976] animate-spin" aria-hidden="true" />
                          ) : it.status === 'ready' ? (
                            <Check className="w-3 h-3 text-[#7cd4a6]" aria-hidden="true" />
                          ) : (
                            <AlertCircle className="w-3 h-3 text-[#f59e0b]" aria-hidden="true" />
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* STEP 2: REVIEW & QUANTITIES */}
          {step === 'review' && items.length > 0 && (
            <div className={items.length === 1 ? 'lg:grid lg:grid-cols-12 lg:gap-6 space-y-5 lg:space-y-0' : 'space-y-4'}>
              {/* Left / main column */}
              <div className={items.length === 1 ? 'lg:col-span-6 space-y-4' : 'space-y-4'}>
                <button
                  type="button"
                  onClick={() => setStep('capture')}
                  className="w-full min-h-[44px] px-4 rounded-xl border border-cellar-border bg-cellar-elevated hover:border-cellar-gold/55 text-xs font-medium text-cellar-text inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <Camera className="w-4 h-4 text-cellar-gold shrink-0" aria-hidden="true" />
                  Scanner une autre étiquette
                </button>

                {/* Single-bottle view */}
                {items.length === 1 && (() => {
                  const item = items[0];
                  const effective = getEffectivePhoto(item);
                  const dup = duplicatesByItemId.get(item.id) ?? null;
                  const metaLine = buildMetadataLine(item);
                  const isEditing = expandedEditorId === item.id || (item.status === 'error' && !item.draft.nom.trim());

                  return (
                    <div className="space-y-4" data-testid="scan-single-review">
                      {/* Label preview & detected identity */}
                      <div className="flex items-start gap-4">
                        <div className="relative w-24 sm:w-28 aspect-[3/4] rounded-2xl overflow-hidden border border-cellar-border bg-cellar-elevated shrink-0">
                          <img
                            src={effective.url}
                            alt={item.draft.nom || 'Étiquette scannée'}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                          {item.webPhotoLoading && (
                            <span
                              title="Recherche de la photo officielle…"
                              className="absolute bottom-1.5 right-1.5 w-6 h-6 rounded-full bg-black/70 text-[#dfb976] inline-flex items-center justify-center"
                            >
                              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                            </span>
                          )}
                        </div>

                        <div className="flex-1 min-w-0 space-y-2">
                          {item.status === 'queued' || item.status === 'analyzing' ? (
                            <div className="space-y-1.5 pt-1">
                              <p className="text-sm font-medium text-cellar-gold inline-flex items-center gap-2">
                                <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                                Analyse de l’étiquette…
                              </p>
                              <p className="text-xs text-cellar-muted">
                                Identification du domaine, du millésime et de l’appellation en cours.
                              </p>
                            </div>
                          ) : item.status === 'error' ? (
                            <div className="space-y-2">
                              <p className="text-xs text-[#e09f3e] flex items-start gap-1.5">
                                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                                <span>{item.errorMessage}</span>
                              </p>
                              <button
                                type="button"
                                onClick={() => handleRetryAnalyze(item.id)}
                                className="min-h-[36px] px-3 rounded-full border border-cellar-border bg-cellar-surface hover:border-cellar-gold/55 text-xs font-medium text-cellar-gold inline-flex items-center gap-1.5 cursor-pointer"
                              >
                                <RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                Réessayer l’analyse
                              </button>
                            </div>
                          ) : (
                            <>
                              <p className="text-xs font-medium text-cellar-sage inline-flex items-center gap-1">
                                <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                Vin reconnu
                              </p>
                              <h3 className="font-serif text-2xl leading-tight font-medium text-cellar-text break-words">
                                {item.draft.nom || 'À compléter'}
                              </h3>
                              {metaLine && (
                                <p className="text-xs text-cellar-secondary tabular-nums">{metaLine}</p>
                              )}
                              {(item.draft.apogee || item.draft.tempService) && (
                                <p className="text-xs text-cellar-muted tabular-nums">
                                  {[
                                    item.draft.apogee ? `Apogée ${item.draft.apogee}` : '',
                                    item.draft.tempService ? `Service ${item.draft.tempService}` : '',
                                  ]
                                    .filter(Boolean)
                                    .join(' · ')}
                                </p>
                              )}
                            </>
                          )}

                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5">
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedEditorId((prev) => (prev === item.id ? null : item.id))
                              }
                              className="text-xs font-medium text-cellar-gold hover:underline underline-offset-4 inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Pencil className="w-3 h-3 shrink-0" aria-hidden="true" />
                              {isEditing ? 'Masquer l’édition' : 'Modifier la fiche'}
                            </button>
                            {item.webPhotoUrl && (
                              <button
                                type="button"
                                onClick={() =>
                                  updateItem(item.id, (it) => ({
                                    ...it,
                                    photoChoice: effective.isWeb ? 'scanned' : 'web',
                                  }))
                                }
                                className="text-xs text-cellar-secondary hover:text-cellar-gold transition-colors cursor-pointer"
                              >
                                {effective.isWeb ? 'Ma photo' : 'Photo officielle'}
                              </button>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Duplicate detection */}
                      {dup && (
                        <div className="rounded-xl border border-cellar-gold/35 bg-cellar-gold/8 px-3.5 py-2.5 flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-xs font-medium text-cellar-text truncate">
                              Déjà en cave ({dup.stock} bout.)
                            </p>
                            <p className="text-[11px] text-cellar-muted truncate">
                              {item.mergeWithExisting
                                ? 'Le stock sera cumulé sur la fiche existante'
                                : 'Une nouvelle fiche sera créée'}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              updateItem(item.id, (it) => ({
                                ...it,
                                mergeWithExisting: !it.mergeWithExisting,
                              }))
                            }
                            className="min-h-[36px] px-3 rounded-full border border-cellar-border bg-cellar-surface text-xs font-medium text-cellar-gold whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            {item.mergeWithExisting ? 'Créer à part' : 'Fusionner'}
                          </button>
                        </div>
                      )}

                      {isEditing && renderQuickEditor(item)}

                      {/* Quantity selector */}
                      <div className="pt-3 border-t border-cellar-border-soft space-y-3">
                        <p className="text-sm font-medium text-cellar-text">Combien de bouteilles ?</p>
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="inline-flex items-center gap-3">
                            <button
                              type="button"
                              onClick={() => handleSetQuantity(item.id, item.quantity - 1)}
                              disabled={item.quantity <= 1}
                              aria-label="Diminuer la quantité"
                              className="w-11 h-11 rounded-full border border-cellar-border bg-cellar-elevated hover:border-cellar-gold/60 inline-flex items-center justify-center text-cellar-text disabled:opacity-40 cursor-pointer"
                            >
                              <Minus className="w-4 h-4" aria-hidden="true" />
                            </button>
                            <span
                              className="text-2xl font-medium text-cellar-text w-10 text-center tabular-nums"
                              data-testid="scan-single-qty"
                            >
                              {item.quantity}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleSetQuantity(item.id, item.quantity + 1)}
                              aria-label="Augmenter la quantité"
                              className="w-11 h-11 rounded-full border border-cellar-border bg-cellar-elevated hover:border-cellar-gold/60 inline-flex items-center justify-center text-cellar-text cursor-pointer"
                            >
                              <Plus className="w-4 h-4" aria-hidden="true" />
                            </button>
                          </div>

                          <div className="flex items-center gap-1.5">
                            {QUICK_QUANTITIES.map((q) => {
                              const active = item.quantity === q;
                              return (
                                <button
                                  key={q}
                                  type="button"
                                  onClick={() => handleSetQuantity(item.id, q)}
                                  className={`min-w-[40px] min-h-[40px] rounded-full text-xs font-medium tabular-nums transition-colors cursor-pointer ${
                                    active
                                      ? 'border border-cellar-gold bg-cellar-gold/15 text-cellar-gold'
                                      : 'border border-cellar-border bg-cellar-surface text-cellar-secondary hover:border-cellar-gold/45'
                                  }`}
                                >
                                  {q}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })()}

                {/* Multi-bottle queue view */}
                {items.length > 1 && (
                  <div className="divide-y divide-cellar-border-soft" data-testid="scan-batch-list">
                    {items.map((item, idx) => {
                      const effective = getEffectivePhoto(item);
                      const dup = duplicatesByItemId.get(item.id) ?? null;
                      const alloc = allocations.get(item.id);
                      const metaLine = buildMetadataLine(item);
                      const isExpanded = expandedEditorId === item.id;

                      return (
                        <div key={item.id} className="py-3.5 first:pt-1 last:pb-1">
                          <div className="flex items-center gap-3">
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedEditorId((prev) => (prev === item.id ? null : item.id))
                              }
                              aria-label={`Modifier ${item.draft.nom || `vin ${idx + 1}`}`}
                              className="relative w-14 h-[72px] rounded-xl overflow-hidden border border-cellar-border bg-cellar-elevated shrink-0 cursor-pointer"
                            >
                              <img
                                src={effective.url}
                                alt={item.draft.nom || `Étiquette ${idx + 1}`}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                              <span className="absolute top-1 left-1 w-5 h-5 rounded-full bg-black/75 text-[#ebd09b] text-[10px] font-semibold inline-flex items-center justify-center tabular-nums">
                                {idx + 1}
                              </span>
                            </button>

                            <div className="flex-1 min-w-0">
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedEditorId((prev) => (prev === item.id ? null : item.id))
                                }
                                className="text-left w-full min-w-0 cursor-pointer"
                              >
                                <p className="font-serif text-lg leading-snug text-cellar-text truncate">
                                  {item.status === 'analyzing'
                                    ? 'Analyse de l’étiquette…'
                                    : item.status === 'queued'
                                      ? 'En attente d’analyse…'
                                      : item.draft.nom || 'Vin à compléter'}
                                </p>
                              </button>

                              {item.status === 'queued' || item.status === 'analyzing' ? (
                                <p className="text-xs text-cellar-gold inline-flex items-center gap-1.5 mt-0.5">
                                  <Loader2 className="w-3 h-3 animate-spin shrink-0" aria-hidden="true" />
                                  {item.status === 'analyzing' ? 'Reconnaissance IA…' : 'Dans la file'}
                                </p>
                              ) : item.status === 'error' ? (
                                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
                                  <span className="text-xs text-[#e09f3e]">
                                    {item.errorStatus === 429 ? 'Quota atteint' : 'À vérifier'}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => handleRetryAnalyze(item.id)}
                                    className="text-xs font-medium text-cellar-gold hover:underline cursor-pointer"
                                  >
                                    Réessayer
                                  </button>
                                </div>
                              ) : (
                                <>
                                  {metaLine && (
                                    <p className="text-xs text-cellar-secondary truncate tabular-nums">
                                      {metaLine}
                                    </p>
                                  )}
                                  <p className="text-[11px] text-cellar-muted truncate tabular-nums mt-0.5">
                                    {dup && item.mergeWithExisting
                                      ? `Fusion avec stock existant (${dup.stock})`
                                      : alloc?.zoneName || 'Sans casier'}
                                    {alloc && alloc.overflowCount > 0
                                      ? ` · ${alloc.overflowCount} à placer`
                                      : ''}
                                  </p>
                                </>
                              )}
                            </div>

                            {/* Compact quantity stepper + remove */}
                            <div className="flex items-center gap-1.5 shrink-0">
                              <div className="inline-flex items-center rounded-full border border-cellar-border bg-cellar-elevated">
                                <button
                                  type="button"
                                  onClick={() => handleSetQuantity(item.id, item.quantity - 1)}
                                  disabled={item.quantity <= 1}
                                  aria-label={`Diminuer quantité pour ${item.draft.nom || `vin ${idx + 1}`}`}
                                  className="min-h-[38px] min-w-[34px] inline-flex items-center justify-center text-cellar-secondary hover:text-cellar-text disabled:opacity-35 cursor-pointer"
                                >
                                  <Minus className="w-3.5 h-3.5" aria-hidden="true" />
                                </button>
                                <span
                                  className="text-sm font-medium text-cellar-text min-w-[20px] text-center tabular-nums"
                                  data-testid={`scan-batch-qty-${idx}`}
                                >
                                  {item.quantity}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleSetQuantity(item.id, item.quantity + 1)}
                                  aria-label={`Augmenter quantité pour ${item.draft.nom || `vin ${idx + 1}`}`}
                                  className="min-h-[38px] min-w-[34px] inline-flex items-center justify-center text-cellar-secondary hover:text-cellar-text cursor-pointer"
                                >
                                  <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                                </button>
                              </div>

                              <button
                                type="button"
                                onClick={() => handleRemoveItem(item.id)}
                                aria-label={`Retirer ${item.draft.nom || `vin ${idx + 1}`}`}
                                className="min-h-[38px] min-w-[34px] rounded-full text-cellar-muted hover:text-cellar-bordeaux-hover inline-flex items-center justify-center cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" aria-hidden="true" />
                              </button>
                            </div>
                          </div>

                          {dup && (
                            <div className="mt-2 ml-[68px] flex items-center gap-2 text-[11px] text-cellar-gold">
                              <span>
                                {item.mergeWithExisting
                                  ? `Doublon détecté : ajout au stock (${dup.stock})`
                                  : 'Sera ajouté comme nouvelle fiche'}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  updateItem(item.id, (it) => ({
                                    ...it,
                                    mergeWithExisting: !it.mergeWithExisting,
                                  }))
                                }
                                className="underline underline-offset-2 cursor-pointer"
                              >
                                {item.mergeWithExisting ? 'Séparer' : 'Fusionner'}
                              </button>
                            </div>
                          )}

                          {isExpanded && renderQuickEditor(item)}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Desktop inline mini-rack for 1-bottle speed */}
              {items.length === 1 && (
                <div className="hidden lg:block lg:col-span-6 lg:border-l lg:border-cellar-border-soft lg:pl-6">
                  {renderMiniRack()}
                </div>
              )}
            </div>
          )}

          {/* STEP 3: PLACEMENT */}
          {step === 'placement' && items.length > 0 && (
            <div className="space-y-4 lg:grid lg:grid-cols-12 lg:gap-6 lg:space-y-0">
              {items.length > 1 && (
                <div className="lg:col-span-5 lg:self-start lg:sticky lg:top-0 space-y-2">
                  <p className="text-xs font-medium text-cellar-muted">
                    Sélectionnez un vin pour ajuster son emplacement :
                  </p>
                  <div className="divide-y divide-cellar-border-soft border border-cellar-border rounded-2xl overflow-hidden bg-cellar-elevated/40">
                    {items.map((it, idx) => {
                      const alloc = allocations.get(it.id);
                      const isSelected = activeItem?.id === it.id;
                      const isValidated = validatedPlacementIds.has(it.id);
                      const coordsLabel = alloc?.slots.length
                        ? alloc.slots.map((s) => `L${s.ligne}C${s.colonne}`).join(', ')
                        : 'Aucune case';
                      return (
                        <button
                          key={it.id}
                          type="button"
                          onClick={() => setActiveItemId(it.id)}
                          className={`w-full px-3.5 py-3 flex items-center gap-3 text-left transition-colors cursor-pointer ${
                            isSelected
                              ? 'bg-cellar-gold/12 text-cellar-text'
                              : 'hover:bg-cellar-elevated text-cellar-secondary'
                          }`}
                        >
                          <span
                            className={`w-6 h-6 rounded-full text-xs font-semibold inline-flex items-center justify-center shrink-0 tabular-nums ${
                              isValidated
                                ? 'bg-cellar-gold text-[#14110e]'
                                : isSelected
                                  ? 'border-2 border-cellar-gold text-cellar-gold'
                                  : 'border border-cellar-border text-cellar-muted'
                            }`}
                          >
                            {isValidated ? (
                              <Check className="w-3.5 h-3.5 stroke-[2.5]" aria-hidden="true" />
                            ) : (
                              idx + 1
                            )}
                          </span>
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-medium text-cellar-text truncate">
                              {it.draft.nom || `Vin ${idx + 1}`}
                            </p>
                            <p className="text-xs text-cellar-muted tabular-nums truncate">
                              {it.quantity} bout. · {alloc?.zoneName ? `${alloc.zoneName} · ` : ''}{coordsLabel}
                            </p>
                          </div>
                          {alloc && alloc.overflowCount > 0 && (
                            <span className="text-[11px] text-cellar-gold shrink-0 tabular-nums">
                              +{alloc.overflowCount} à placer
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className={items.length > 1 ? 'lg:col-span-7' : 'lg:col-span-12'}>
                {renderMiniRack()}
              </div>
            </div>
          )}
        </div>

        {/* Sticky Footer CTA (Thumb zone) */}
        <div className="px-4 sm:px-6 py-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] border-t border-cellar-border-soft bg-cellar-surface shrink-0">
          {step === 'capture' && (
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs text-cellar-muted truncate tabular-nums">
                {items.length === 0
                  ? 'Aucune photo ajoutée'
                  : `${items.length} photo${items.length > 1 ? 's' : ''} prête${items.length > 1 ? 's' : ''}`}
              </p>
              <button
                type="button"
                disabled={items.length === 0}
                onClick={() => {
                  setActiveItemId((prev) => prev || items[0]?.id || null);
                  setStep('review');
                }}
                className="min-h-[46px] px-6 rounded-full bg-cellar-bordeaux hover:bg-cellar-bordeaux-hover text-sm font-medium text-[#fffaf5] inline-flex items-center gap-2 transition-colors disabled:opacity-40 whitespace-nowrap cursor-pointer"
              >
                <span>
                  {items.length > 1 ? `Vérifier (${items.length})` : 'Vérifier la fiche'}
                </span>
                <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
              </button>
            </div>
          )}

          {step === 'review' && (
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
              <p className="text-xs text-cellar-muted tabular-nums text-center sm:text-left">
                {missingNameCount > 0
                  ? `${missingNameCount} fiche${missingNameCount > 1 ? 's' : ''} sans nom à compléter`
                  : totalOverflow > 0
                    ? `${totalBottles - totalOverflow} placée${totalBottles - totalOverflow > 1 ? 's' : ''} · ${totalOverflow} à placer`
                    : `${totalBottles} bouteille${totalBottles > 1 ? 's' : ''} · vérifiez l’emplacement avant validation`}
              </p>

              <div className="flex items-center gap-2">
                {/* Mobile or multi-bottle: always step through placement rack to validate slots */}
                <button
                  type="button"
                  onClick={() => {
                    setActiveItemId((prev) => prev || items[0]?.id || null);
                    setStep('placement');
                  }}
                  data-testid="scan-go-placement"
                  className={`${
                    items.length === 1 ? 'lg:hidden' : ''
                  } flex-1 sm:flex-initial min-h-[46px] px-6 rounded-full bg-cellar-bordeaux hover:bg-cellar-bordeaux-hover text-sm font-medium text-[#fffaf5] inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer`}
                >
                  <MapPin className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>
                    {items.length > 1
                      ? `Valider les emplacements (${totalBottles})`
                      : 'Choisir et valider l’emplacement'}
                  </span>
                  <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
                </button>

                {/* Desktop solo: mini-rack is already visible side-by-side, so validate directly */}
                {items.length === 1 && (
                  <button
                    type="button"
                    disabled={!canConfirmSave}
                    onClick={handleConfirmAll}
                    data-testid="scan-confirm-save"
                    className="hidden lg:inline-flex flex-initial min-h-[46px] px-6 rounded-full bg-cellar-bordeaux hover:bg-cellar-bordeaux-hover text-sm font-medium text-[#fffaf5] items-center justify-center gap-2 transition-colors disabled:opacity-45 whitespace-nowrap cursor-pointer"
                  >
                    {analyzingCount > 0 ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                        <span>Analyse…</span>
                      </>
                    ) : (
                      <>
                        <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span>
                          Valider l’emplacement ({totalBottles})
                        </span>
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>
          )}

          {step === 'placement' && (
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
              <div className="text-xs text-cellar-muted tabular-nums text-center sm:text-left">
                {missingNameCount > 0 ? (
                  <button
                    type="button"
                    onClick={() => setStep('review')}
                    className="text-[#e09f3e] underline underline-offset-2 cursor-pointer"
                  >
                    {missingNameCount} fiche{missingNameCount > 1 ? 's' : ''} sans nom à compléter (retour aux fiches)
                  </button>
                ) : analyzingCount > 0 ? (
                  <span>Analyse IA en cours ({analyzingCount} restante{analyzingCount > 1 ? 's' : ''})…</span>
                ) : totalOverflow > 0 ? (
                  <span>{totalBottles - totalOverflow} placée{totalBottles - totalOverflow > 1 ? 's' : ''} en casier · {totalOverflow} à placer</span>
                ) : (
                  <span>
                    {totalBottles > 1
                      ? `Toutes les ${totalBottles} bouteilles ont un emplacement réservé`
                      : 'La bouteille a un emplacement réservé'}
                  </span>
                )}
              </div>
              <button
                type="button"
                disabled={!canConfirmSave}
                onClick={handleConfirmAll}
                data-testid="scan-confirm-save"
                className="w-full sm:w-auto min-h-[46px] px-6 rounded-full bg-cellar-bordeaux hover:bg-cellar-bordeaux-hover text-sm font-medium text-[#fffaf5] inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-45 whitespace-nowrap cursor-pointer"
              >
                {analyzingCount > 0 ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                    <span>Analyse…</span>
                  </>
                ) : (
                  <>
                    <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>
                      {items.length > 1
                        ? `Valider les emplacements (${totalBottles})`
                        : `Valider l’emplacement (${totalBottles})`}
                    </span>
                  </>
                )}
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Real bottle photo picker for any scanned item */}
      {photoPickerItem && photoPickerWine && (
        <RealPhotoPickerModal
          open={Boolean(photoPickerItem)}
          wine={photoPickerWine}
          onClose={() => setPhotoPickerItemId(null)}
          onSelectPhoto={(dataUrl, domain) => {
            updateItem(photoPickerItem.id, (it) => ({
              ...it,
              photoChoice: 'manual',
              manualPhotoUrl: dataUrl,
              manualPhotoSource: 'web',
              manualPhotoDomain: domain || undefined,
            }));
            setPhotoPickerItemId(null);
          }}
        />
      )}
    </div>
  );
}
