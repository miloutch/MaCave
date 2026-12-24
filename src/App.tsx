/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useEffect, useMemo, useCallback, useRef, lazy, Suspense } from 'react';
import {
  LayoutGrid,
  List,
  Sparkles,
  BarChart3,
  Wrench,
  Plus,
  Mic,
  Camera,
  Sun,
  Moon,
} from 'lucide-react';
import type {
  AppTab,
  CellarData,
  CellarSlot,
  CellarZone,
  ImportSummary,
  MaturityStatus,
  Producer,
  Wine,
  WineColor,
  WineFilterPreset,
} from './types/cellar';
import { createEmptyCellar, createSeedCellar } from './data/seedCellar';
import { loadCellarData, saveCellarData } from './utils/storage';
import {
  backfillCellarFromVinsCsv,
  decodeCsvBytes,
  repairCellarEncoding,
} from './utils/plocParser';
import { countIncompleteWines, isWineIncomplete, mergeBatchEnrichment } from './utils/enrichment';
import { enrichWinesBatchWithGemini } from './utils/geminiClient';
import { autoFetchRealBottlePhotos, hasRealBottlePhoto } from './utils/photoClient';
import { autoFetchWineMarketPrices, fetchSingleWineMarketPrice } from './utils/priceClient';
import { formatEuro, formatSignedEuro } from './utils/wineTheme';
import {
  consumeBottles,
  deleteCellarZone,
  deleteWineReference,
  moveBottleSlot,
  placeUnplacedBottle,
  restockWine,
  restoreConsumedEntry,
  updateConsumedEntry,
  upsertCellarZone,
  upsertWine,
  type SlotCoord,
} from './utils/cellarActions';
import { applyBatchScanToCellar, type BatchSaveEntry } from './utils/batchPlacement';
import {
  moveMultipleBottleSlots,
  multiSlotKey,
  planMultiBottleMove,
  removeMultipleSlots,
  type MultiRemoveMode,
} from './utils/multiSlotActions';
import { CaveView, type CaveViewMode } from './components/CaveView';
import { SearchView } from './components/SearchView';
import { BottleDrawer } from './components/BottleDrawer';
import { VoiceAddModal } from './components/VoiceAddModal';
import { PhotoScanModal } from './components/PhotoScanModal';
import { BatchRemoveConfirmModal } from './components/BatchRemoveConfirmModal';
import { ToastHost, type ToastItem, type ToastKind } from './components/ToastHost';

const SommelierView = lazy(() =>
  import('./components/SommelierView').then((m) => ({ default: m.SommelierView }))
);
const StatsView = lazy(() =>
  import('./components/StatsView').then((m) => ({ default: m.StatsView }))
);
const ToolsView = lazy(() =>
  import('./components/ToolsView').then((m) => ({ default: m.ToolsView }))
);
const WineFormModal = lazy(() =>
  import('./components/WineFormModal').then((m) => ({ default: m.WineFormModal }))
);
const ConsumeConfirmModal = lazy(() =>
  import('./components/ConsumeConfirmModal').then((m) => ({ default: m.ConsumeConfirmModal }))
);
const RealPhotoPickerModal = lazy(() =>
  import('./components/RealPhotoPickerModal').then((m) => ({ default: m.RealPhotoPickerModal }))
);
const ZoneModal = lazy(() =>
  import('./components/ZoneModal').then((m) => ({ default: m.ZoneModal }))
);

const CSV_BACKFILL_FLAG = 'gusdark_csv_bf_v1';

type ThemeMode = 'light' | 'dark';

const REFERENCE_VINS_CSV_URL = '/assets/aistudio/Vins__2__380c49f9.csv';

const NAV_ITEMS: Array<{ id: AppTab; label: string; icon: typeof LayoutGrid }> = [
  { id: 'cave', label: 'Cave', icon: LayoutGrid },
  { id: 'recherche', label: 'Vins', icon: List },
  { id: 'sommelier', label: 'Sommelier', icon: Sparkles },
  { id: 'stats', label: 'Stats', icon: BarChart3 },
  { id: 'outils', label: 'Outils', icon: Wrench },
];

export default function App() {
  const [cellar, setCellar] = useState<CellarData>(() => createSeedCellar());
  const [hydrated, setHydrated] = useState(false);
  const [activeTab, setActiveTab] = useState<AppTab>('cave');
  const [activeZoneName, setActiveZoneName] = useState('Casier droite');
  const [wineFilterPreset, setWineFilterPreset] = useState<WineFilterPreset | null>(null);
  const [viewMode, setViewMode] = useState<CaveViewMode>(() => {
    try {
      const saved = localStorage.getItem('caveau_view_mode');
      return saved === 'grid' ? 'grid' : 'rack';
    } catch {
      return 'rack';
    }
  });

  const handleChangeViewMode = useCallback((mode: CaveViewMode) => {
    setViewMode(mode);
    try {
      localStorage.setItem('caveau_view_mode', mode);
    } catch {
      // ignore
    }
  }, []);

  // Interactive cellar states
  const [selectedWineId, setSelectedWineId] = useState<string | null>(null);
  const [selectedSlot, setSelectedSlot] = useState<CellarSlot | null>(null);
  const [highlightedWineId, setHighlightedWineId] = useState<string | null>(null);
  const [movingSlot, setMovingSlot] = useState<CellarSlot | null>(null);
  const [placingUnplacedId, setPlacingUnplacedId] = useState<string | null>(null);

  // Multi-selection & multi-move states
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedSlotKeys, setSelectedSlotKeys] = useState<Set<string>>(() => new Set());
  const [movingMultiSlots, setMovingMultiSlots] = useState<CellarSlot[]>([]);
  const [multiMoveMode, setMultiMoveMode] = useState<'block' | 'manual'>('block');
  const [multiMoveTargets, setMultiMoveTargets] = useState<SlotCoord[]>([]);
  const [multiMoveError, setMultiMoveError] = useState('');
  const [batchRemoveOpen, setBatchRemoveOpen] = useState(false);

  // Modals
  const [wineModalOpen, setWineModalOpen] = useState(false);
  const [editingWine, setEditingWine] = useState<Wine | null>(null);
  const [targetEmptySlot, setTargetEmptySlot] = useState<{
    zoneName: string;
    ligne: number;
    colonne: number;
  } | null>(null);
  const [autoFocusGemini, setAutoFocusGemini] = useState(false);

  const [zoneModalOpen, setZoneModalOpen] = useState(false);
  const [editingZone, setEditingZone] = useState<CellarZone | null>(null);
  const [voiceModalOpen, setVoiceModalOpen] = useState(false);
  const [scanModalOpen, setScanModalOpen] = useState(false);
  const [theme, setTheme] = useState<ThemeMode>(() => {
    try {
      const saved = localStorage.getItem('caveau_theme');
      if (saved === 'light' || saved === 'dark') return saved;
    } catch {
      // ignore
    }
    return 'dark';
  });

  useEffect(() => {
    const isDark = theme === 'dark';
    document.documentElement.classList.toggle('dark', isDark);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', isDark ? '#0d0f12' : '#f7f4ee');
    }
    try {
      localStorage.setItem('caveau_theme', theme);
    } catch {
      // ignore
    }
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);
  const [pendingConsume, setPendingConsume] = useState<{
    wine: Wine;
    preferredSlot?: CellarSlot;
    preferredZoneName?: string;
    initialCount?: number;
    voiceCommandTranscript?: string;
  } | null>(null);

  // Batch AI enrichment state
  const [batchRunning, setBatchRunning] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number } | null>(null);
  const cancelBatchRef = useRef(false);

  // Batch real bottle label photo retrieval state
  const [photoBatchRunning, setPhotoBatchRunning] = useState(false);
  const [photoBatchProgress, setPhotoBatchProgress] = useState<{ done: number; total: number } | null>(null);
  const cancelPhotoBatchRef = useRef(false);
  const [pickerWine, setPickerWine] = useState<Wine | null>(null);

  // Batch & single live market price refresh state
  const [priceBatchRunning, setPriceBatchRunning] = useState(false);
  const [priceBatchProgress, setPriceBatchProgress] = useState<{ done: number; total: number } | null>(null);
  const cancelPriceBatchRef = useRef(false);
  const [refreshingSinglePriceId, setRefreshingSinglePriceId] = useState<string | null>(null);

  // Toasts
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  // Mobile / browser Back button history stack
  const tabHistoryRef = useRef<AppTab[]>([]);
  const searchBackRef = useRef<(() => boolean) | null>(null);
  const sentinelPushedRef = useRef(false);
  const handleRegisterSearchBack = useCallback((fn: (() => boolean) | null) => {
    searchBackRef.current = fn;
  }, []);

  const navigateToTab = useCallback((nextTab: AppTab) => {
    setActiveTab((prev) => {
      if (prev === nextTab) return prev;
      tabHistoryRef.current = [...tabHistoryRef.current.slice(-15), prev];
      return nextTab;
    });
  }, []);

  const canGoBackRef = useRef(false);
  const performBackStepRef = useRef<() => boolean>(() => false);

  const notify = useCallback((message: string, kind: ToastKind = 'success') => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { id, message, kind }]);
    const duration = kind === 'error' ? 7500 : 3600;
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, duration);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Load persisted data immediately on boot; run optional CSV purchase-price backfill once in background
  useEffect(() => {
    let active = true;
    const hydrate = async () => {
      const stored = await loadCellarData();
      if (!active) return;
      if (stored) {
        const { data: cleaned, fixedCount } = repairCellarEncoding(stored);
        setCellar(cleaned);
        if (cleaned.zones[0]) setActiveZoneName(cleaned.zones[0].nom);
        setHydrated(true);
        if (fixedCount > 0) {
          saveCellarData(cleaned);
        }

        let alreadyBackfilled = false;
        try {
          alreadyBackfilled = localStorage.getItem(CSV_BACKFILL_FLAG) === '1';
        } catch {
          alreadyBackfilled = false;
        }
        if (!alreadyBackfilled) {
          const runBgBackfill = async () => {
            try {
              const res = await fetch(REFERENCE_VINS_CSV_URL);
              if (!active || !res.ok) return;
              const buf = await res.arrayBuffer();
              if (!active) return;
              const { text } = decodeCsvBytes(buf);
              const bf = backfillCellarFromVinsCsv(cleaned, text, {
                mapEstimationToPurchasePrice: true,
                onlyPurchasePrice: true,
              });
              try {
                localStorage.setItem(CSV_BACKFILL_FLAG, '1');
              } catch {
                // ignore
              }
              if (bf.purchasePricesFilled > 0 && active) {
                setCellar((prev) => {
                  const merged = backfillCellarFromVinsCsv(prev, text, {
                    mapEstimationToPurchasePrice: true,
                    onlyPurchasePrice: true,
                  });
                  return merged.purchasePricesFilled > 0 ? merged.data : prev;
                });
                notify(
                  `${bf.purchasePricesFilled} prix d’achat récupéré${bf.purchasePricesFilled > 1 ? 's' : ''} depuis votre fichier CSV.`,
                  'info'
                );
              }
            } catch {
              // Ignore if reference CSV is unavailable offline
            }
          };
          window.setTimeout(runBgBackfill, 250);
        }
      } else {
        setHydrated(true);
      }
    };
    hydrate();
    return () => {
      active = false;
    };
  }, [notify]);

  // Persist changes whenever cellar updates after hydration (debounced + flush on hide/close)
  const latestCellarRef = useRef(cellar);
  latestCellarRef.current = cellar;
  const dirtySaveRef = useRef(false);

  useEffect(() => {
    if (!hydrated) return;
    dirtySaveRef.current = true;
    const timer = window.setTimeout(() => {
      dirtySaveRef.current = false;
      saveCellarData(latestCellarRef.current);
    }, 400);
    return () => window.clearTimeout(timer);
  }, [cellar, hydrated]);

  useEffect(() => {
    const flush = () => {
      if (dirtySaveRef.current) {
        dirtySaveRef.current = false;
        saveCellarData(latestCellarRef.current);
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  const handleOpenNewZone = useCallback(() => {
    setEditingZone(null);
    setZoneModalOpen(true);
  }, []);
  const handleOpenEditZone = useCallback((z: CellarZone) => {
    setEditingZone(z);
    setZoneModalOpen(true);
  }, []);
  const selectedSlotsList = useMemo(
    () => cellar.slots.filter((s) => selectedSlotKeys.has(multiSlotKey(s))),
    [cellar.slots, selectedSlotKeys]
  );

  const multiMoveTargetKeys = useMemo(
    () => new Set(multiMoveTargets.map(multiSlotKey)),
    [multiMoveTargets]
  );

  const handleCancelMove = useCallback(() => {
    setMovingSlot(null);
    setMovingMultiSlots([]);
    setMultiMoveTargets([]);
    setMultiMoveError('');
    setMultiMoveMode('block');
  }, []);

  const handleToggleSelectionMode = useCallback(() => {
    setMovingSlot(null);
    setPlacingUnplacedId(null);
    setMovingMultiSlots([]);
    setMultiMoveTargets([]);
    setMultiMoveError('');
    setMultiMoveMode('block');
    setSelectionMode((prev) => {
      if (prev) {
        setSelectedSlotKeys(new Set());
      }
      return !prev;
    });
  }, []);

  const handleClearSelection = useCallback(() => {
    setSelectedSlotKeys(new Set());
  }, []);

  const handleLongPressOccupiedSlot = useCallback(
    (slot: CellarSlot) => {
      if (movingMultiSlots.length > 0 || movingSlot || placingUnplacedId) return;
      const key = multiSlotKey(slot);
      setSelectionMode(true);
      setSelectedSlotKeys((prev) => {
        if (prev.has(key)) return prev;
        const next = new Set(prev);
        next.add(key);
        return next;
      });
    },
    [movingMultiSlots.length, movingSlot, placingUnplacedId]
  );

  const handleStartMultiMove = useCallback(() => {
    if (selectedSlotsList.length === 0) return;
    setMovingSlot(null);
    setPlacingUnplacedId(null);
    setMultiMoveError('');
    setMultiMoveTargets([]);
    setMultiMoveMode('block');
    setMovingMultiSlots(selectedSlotsList);
    notify(
      `Touchez une case vide pour déposer les ${selectedSlotsList.length} bouteilles.`,
      'info'
    );
  }, [selectedSlotsList, notify]);

  const handleChangeMultiMoveMode = useCallback((mode: 'block' | 'manual') => {
    setMultiMoveMode(mode);
    setMultiMoveTargets([]);
    setMultiMoveError('');
  }, []);

  const handleConfirmManualMultiMove = useCallback(() => {
    const res = moveMultipleBottleSlots(cellar, movingMultiSlots, multiMoveTargets);
    if (!res.ok) {
      setMultiMoveError(res.message);
      notify(res.message, 'error');
      return;
    }
    setCellar(res.data);
    setMovingMultiSlots([]);
    setMultiMoveTargets([]);
    setMultiMoveError('');
    setSelectionMode(false);
    setSelectedSlotKeys(new Set());
    notify(
      `${res.movedCount} bouteille${res.movedCount > 1 ? 's déplacées' : ' déplacée'}.`
    );
  }, [cellar, movingMultiSlots, multiMoveTargets, notify]);

  const handleRequestMultiRemove = useCallback(() => {
    if (selectedSlotsList.length === 0) return;
    setBatchRemoveOpen(true);
  }, [selectedSlotsList.length]);

  const handleConfirmMultiRemove = useCallback(
    (mode: MultiRemoveMode) => {
      const res = removeMultipleSlots(cellar, selectedSlotsList, mode);
      setCellar(res.data);
      setBatchRemoveOpen(false);
      setSelectionMode(false);
      setSelectedSlotKeys(new Set());
      setMovingMultiSlots([]);
      setMultiMoveTargets([]);
      setMultiMoveError('');
      const count = res.removedSlots.length;
      if (count > 0) {
        notify(
          mode === 'consumed'
            ? `${count} bouteille${count > 1 ? 's marquées' : ' marquée'} comme dégustée${count > 1 ? 's' : ''}.`
            : `${count} bouteille${count > 1 ? 's supprimées' : ' supprimée'} de la cave.`
        );
      }
    },
    [cellar, selectedSlotsList, notify]
  );

  const handleStartPlaceUnplaced = useCallback((id: string) => {
    setMovingSlot(null);
    setPlacingUnplacedId(id);
  }, []);
  const handleCancelPlaceUnplaced = useCallback(() => setPlacingUnplacedId(null), []);
  const handleClearHighlight = useCallback(() => setHighlightedWineId(null), []);
  const handleClearFilterPreset = useCallback(() => setWineFilterPreset(null), []);
  const handleSelectWineFromSearch = useCallback((wine: Wine, firstSlot?: CellarSlot) => {
    setSelectedWineId(wine.idVin);
    setSelectedSlot(firstSlot ?? null);
  }, []);

  // Keep activeZoneName valid when zones change
  useEffect(() => {
    if (cellar.zones.length > 0 && !cellar.zones.some((z) => z.nom === activeZoneName)) {
      setActiveZoneName(cellar.zones[0].nom);
    }
  }, [cellar.zones, activeZoneName]);

  const winesById = useMemo(() => {
    const map = new Map<string, Wine>();
    for (const w of cellar.wines) map.set(w.idVin, w);
    return map;
  }, [cellar.wines]);

  const producersById = useMemo(() => {
    const map = new Map<string, Producer>();
    for (const p of cellar.producers) map.set(p.idContact, p);
    return map;
  }, [cellar.producers]);

  const incompleteCount = useMemo(() => countIncompleteWines(cellar.wines), [cellar.wines]);
  const missingRealPhotosCount = useMemo(
    () => cellar.wines.reduce((acc, w) => acc + (hasRealBottlePhoto(w) ? 0 : 1), 0),
    [cellar.wines]
  );

  const selectedWine = selectedWineId ? winesById.get(selectedWineId) ?? null : null;
  const selectedProducer = selectedWine?.idContact
    ? producersById.get(selectedWine.idContact)
    : undefined;
  const selectedWineSlots = useMemo(
    () => (selectedWineId ? cellar.slots.filter((s) => s.idVin === selectedWineId) : []),
    [cellar.slots, selectedWineId]
  );
  const selectedZonesSummary = useMemo(() => {
    if (selectedWineSlots.length === 0) return '';
    if (selectedWineSlots.length === 1) {
      const s = selectedWineSlots[0];
      return `${s.zoneName} · L${s.ligne} C${s.colonne}`;
    }
    const byZone = new Map<string, number>();
    for (const s of selectedWineSlots) {
      byZone.set(s.zoneName, (byZone.get(s.zoneName) ?? 0) + 1);
    }
    return Array.from(byZone.entries())
      .map(([name, count]) => `${name} (${count})`)
      .join(', ');
  }, [selectedWineSlots]);

  const livePendingWine = pendingConsume
    ? winesById.get(pendingConsume.wine.idVin) ?? pendingConsume.wine
    : null;

  // Wire browser / phone hardware Back button (popstate) to step back cleanly inside Caveau
  useEffect(() => {
    const hasOpenOverlay = Boolean(
      batchRemoveOpen || pendingConsume || pickerWine || scanModalOpen || voiceModalOpen || zoneModalOpen || wineModalOpen || selectedWineId
    );
    const hasTabBack = tabHistoryRef.current.length > 0 || activeTab !== 'cave';
    canGoBackRef.current = hasOpenOverlay || hasTabBack;

    if (canGoBackRef.current && !sentinelPushedRef.current) {
      window.history.pushState({ caveauSentinel: true }, '');
      sentinelPushedRef.current = true;
    }

    performBackStepRef.current = () => {
      const overlayCount = [
        batchRemoveOpen,
        pendingConsume,
        pickerWine,
        scanModalOpen,
        voiceModalOpen,
        zoneModalOpen,
        wineModalOpen,
        selectedWineId,
      ].filter(Boolean).length;
      if (batchRemoveOpen) {
        setBatchRemoveOpen(false);
        return overlayCount > 1 || tabHistoryRef.current.length > 0 || activeTab !== 'cave';
      }
      if (pendingConsume) {
        setPendingConsume(null);
        return overlayCount > 1 || tabHistoryRef.current.length > 0 || activeTab !== 'cave';
      }
      if (pickerWine) {
        setPickerWine(null);
        return overlayCount > 1 || tabHistoryRef.current.length > 0 || activeTab !== 'cave';
      }
      if (scanModalOpen) {
        setScanModalOpen(false);
        return overlayCount > 1 || tabHistoryRef.current.length > 0 || activeTab !== 'cave';
      }
      if (voiceModalOpen) {
        setVoiceModalOpen(false);
        return overlayCount > 1 || tabHistoryRef.current.length > 0 || activeTab !== 'cave';
      }
      if (zoneModalOpen) {
        setZoneModalOpen(false);
        setEditingZone(null);
        return overlayCount > 1 || tabHistoryRef.current.length > 0 || activeTab !== 'cave';
      }
      if (wineModalOpen) {
        setWineModalOpen(false);
        setEditingWine(null);
        setTargetEmptySlot(null);
        return overlayCount > 1 || tabHistoryRef.current.length > 0 || activeTab !== 'cave';
      }
      if (selectedWineId) {
        setSelectedWineId(null);
        setSelectedSlot(null);
        return tabHistoryRef.current.length > 0 || activeTab !== 'cave';
      }
      if (activeTab === 'recherche' && searchBackRef.current?.()) {
        return true;
      }
      if (tabHistoryRef.current.length > 0) {
        const prevTab = tabHistoryRef.current.pop()!;
        setActiveTab(prevTab);
        return tabHistoryRef.current.length > 0 || prevTab !== 'cave';
      }
      if (activeTab !== 'cave') {
        setActiveTab('cave');
        return false;
      }
      return false;
    };
  }, [batchRemoveOpen, pendingConsume, pickerWine, scanModalOpen, voiceModalOpen, zoneModalOpen, wineModalOpen, selectedWineId, activeTab]);

  useEffect(() => {
    const onPopState = () => {
      sentinelPushedRef.current = false;
      const keepSentinel = performBackStepRef.current();
      if (keepSentinel) {
        window.history.pushState({ caveauSentinel: true }, '');
        sentinelPushedRef.current = true;
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Handlers
  const handleConsumeOne = useCallback(
    (wine: Wine, slot?: CellarSlot) => {
      if (wine.stock <= 0) {
        notify(`Aucune bouteille de « ${wine.nom} » en stock.`, 'info');
        return;
      }
      setPendingConsume({ wine, preferredSlot: slot });
    },
    [notify]
  );

  const handleConfirmConsume = useCallback(
    (
      wine: Wine,
      selectedSlots: SlotCoord[],
      count: number,
      tastingNote?: string,
      tastingScore?: number | null
    ) => {
      const result = consumeBottles(cellar, wine.idVin, selectedSlots, count, tastingNote, tastingScore);
      const totalRemoved = result.removedSlots.length + result.unplacedConsumedCount;
      if (totalRemoved === 0) {
        setPendingConsume(null);
        notify(`Aucune bouteille de « ${wine.nom} » n’a pu être sortie.`, 'info');
        return;
      }

      setCellar(result.data);
      setPendingConsume(null);

      if (result.removedSlots.length === 1 && totalRemoved === 1) {
        const rs = result.removedSlots[0];
        notify(`1 bouteille de « ${wine.nom} » sortie (${rs.zoneName} · L${rs.ligne} C${rs.colonne}).`);
      } else if (result.removedSlots.length > 0) {
        const first = result.removedSlots[0];
        const extra = result.removedSlots.length > 1 ? ` + ${result.removedSlots.length - 1}` : '';
        notify(
          `${totalRemoved} ${totalRemoved > 1 ? 'bouteilles' : 'bouteille'} de « ${wine.nom} » ${totalRemoved > 1 ? 'sorties' : 'sortie'} (${first.zoneName} · L${first.ligne} C${first.colonne}${extra}).`
        );
      } else {
        notify(
          `${totalRemoved} ${totalRemoved > 1 ? 'bouteilles' : 'bouteille'} de « ${wine.nom} » ${totalRemoved > 1 ? 'sorties' : 'sortie'} (hors plan).`
        );
      }

      const updatedWine = result.data.wines.find((w) => w.idVin === wine.idVin);
      if (!updatedWine || updatedWine.stock <= 0) {
        setSelectedWineId(null);
        setSelectedSlot(null);
      } else if (
        selectedSlot &&
        result.removedSlots.some(
          (rs) =>
            rs.zoneName === selectedSlot.zoneName &&
            rs.ligne === selectedSlot.ligne &&
            rs.colonne === selectedSlot.colonne
        )
      ) {
        setSelectedWineId(null);
        setSelectedSlot(null);
      }
    },
    [cellar, selectedSlot, notify]
  );

  const handleRestockWine = useCallback(
    (wine: Wine, addCount = 1) => {
      const res = restockWine(cellar, wine.idVin, addCount);
      setCellar(res.data);
      notify(
        `+${addCount} ${addCount > 1 ? 'bouteilles ajoutées' : 'bouteille ajoutée'} au stock de « ${wine.nom} » (à placer).`
      );
    },
    [cellar, notify]
  );

  const handleIncrementExistingWine = useCallback(
    (
      existingWine: Wine,
      addCount: number,
      targetSlot?: { zoneName: string; ligne: number; colonne: number } | null
    ) => {
      const slotsToAdd = targetSlot ? [targetSlot] : [];
      const res = restockWine(cellar, existingWine.idVin, addCount, slotsToAdd);
      setCellar(res.data);
      setWineModalOpen(false);
      setEditingWine(null);
      setTargetEmptySlot(null);
      notify(
        targetSlot && res.addedSlotsCount > 0
          ? `+${addCount} ${addCount > 1 ? 'bouteilles ajoutées' : 'bouteille ajoutée'} à « ${existingWine.nom} » (${targetSlot.zoneName} · L${targetSlot.ligne} C${targetSlot.colonne}).`
          : `+${addCount} ${addCount > 1 ? 'bouteilles ajoutées' : 'bouteille ajoutée'} à la fiche existante « ${existingWine.nom} ».`
      );
    },
    [cellar, notify]
  );

  const handleRestoreConsumed = useCallback(
    (entryId: string) => {
      const entry = cellar.consumed.find((c) => c.id === entryId);
      const res = restoreConsumedEntry(cellar, entryId);
      setCellar(res.data);
      if (!entry) return;
      if (res.restoredTo) {
        notify(
          `« ${entry.nomDuVin} » remise en cave (${res.restoredTo.zoneName} · L${res.restoredTo.ligne} C${res.restoredTo.colonne}).`
        );
      } else {
        notify(
          `« ${entry.nomDuVin} » remise en stock (emplacement d’origine occupé — ajoutée à placer).`,
          'info'
        );
      }
    },
    [cellar, notify]
  );

  const handleUpdateConsumed = useCallback(
    (
      entryId: string,
      patch: { noteDegustation?: string; noteDegustationScore?: number | null }
    ) => {
      setCellar((prev) => updateConsumedEntry(prev, entryId, patch));
      notify('Note de dégustation enregistrée.');
    },
    [notify]
  );

  const handleClickOccupiedSlot = useCallback(
    (slot: CellarSlot) => {
      if (movingMultiSlots.length > 0) {
        const clickedKey = multiSlotKey(slot);
        const isMovingSource = movingMultiSlots.some((s) => multiSlotKey(s) === clickedKey);
        if (multiMoveMode === 'block' && isMovingSource) {
          const plan = planMultiBottleMove(cellar.zones, cellar.slots, movingMultiSlots, {
            zoneName: slot.zoneName,
            ligne: slot.ligne,
            colonne: slot.colonne,
          });
          if (!plan.ok) {
            setMultiMoveError(plan.message);
            notify(plan.message, 'error');
            return;
          }
          const applied = moveMultipleBottleSlots(cellar, movingMultiSlots, plan.targets);
          if (!applied.ok) {
            setMultiMoveError(applied.message);
            notify(applied.message, 'error');
            return;
          }
          setCellar(applied.data);
          setMovingMultiSlots([]);
          setMultiMoveTargets([]);
          setMultiMoveError('');
          setSelectionMode(false);
          setSelectedSlotKeys(new Set());
          notify(
            `${applied.movedCount} bouteille${applied.movedCount > 1 ? 's déplacées' : ' déplacée'} vers ${slot.zoneName}.`
          );
          return;
        }
        const msg = 'Cet emplacement est déjà occupé par une autre bouteille. Choisissez une case libre.';
        setMultiMoveError(msg);
        notify(msg, 'error');
        return;
      }

      if (selectionMode) {
        const key = multiSlotKey(slot);
        setSelectedSlotKeys((prev) => {
          const next = new Set(prev);
          if (next.has(key)) next.delete(key);
          else next.add(key);
          return next;
        });
        return;
      }

      if (movingSlot) {
        notify('Veuillez cliquer sur un emplacement vide pour déplacer la bouteille.', 'info');
        return;
      }
      if (placingUnplacedId) {
        notify('Veuillez cliquer sur un emplacement vide pour placer la bouteille.', 'info');
        return;
      }
      setSelectedWineId(slot.idVin);
      setSelectedSlot(slot);
    },
    [movingMultiSlots, multiMoveMode, selectionMode, movingSlot, placingUnplacedId, cellar, notify]
  );

  const handleClickEmptySlot = useCallback(
    (zoneName: string, ligne: number, colonne: number) => {
      if (movingMultiSlots.length > 0) {
        const targetCoord = { zoneName, ligne, colonne };
        if (multiMoveMode === 'manual') {
          const key = multiSlotKey(targetCoord);
          setMultiMoveTargets((prev) => {
            if (prev.some((c) => multiSlotKey(c) === key)) {
              setMultiMoveError('');
              return prev.filter((c) => multiSlotKey(c) !== key);
            }
            if (prev.length >= movingMultiSlots.length) {
              setMultiMoveError(
                `Vous avez déjà sélectionné les ${movingMultiSlots.length} emplacements nécessaires. Retirez une case ou validez.`
              );
              return prev;
            }
            setMultiMoveError('');
            return [...prev, targetCoord];
          });
          return;
        }

        const plan = planMultiBottleMove(cellar.zones, cellar.slots, movingMultiSlots, targetCoord);
        if (!plan.ok) {
          setMultiMoveError(plan.message);
          notify(plan.message, 'error');
          return;
        }
        const applied = moveMultipleBottleSlots(cellar, movingMultiSlots, plan.targets);
        if (!applied.ok) {
          setMultiMoveError(applied.message);
          notify(applied.message, 'error');
          return;
        }
        setCellar(applied.data);
        setMovingMultiSlots([]);
        setMultiMoveTargets([]);
        setMultiMoveError('');
        setSelectionMode(false);
        setSelectedSlotKeys(new Set());
        notify(
          `${applied.movedCount} bouteille${applied.movedCount > 1 ? 's déplacées' : ' déplacée'} vers ${zoneName}.`
        );
        return;
      }

      if (selectionMode) {
        return;
      }

      if (movingSlot) {
        const res = moveBottleSlot(
          cellar,
          {
            zoneName: movingSlot.zoneName,
            ligne: movingSlot.ligne,
            colonne: movingSlot.colonne,
          },
          { zoneName, ligne, colonne }
        );
        if (res.moved) {
          setCellar(res.data);
          notify(`Bouteille déplacée vers ${zoneName} · L${ligne} C${colonne}.`);
        }
        setMovingSlot(null);
        return;
      }

      if (placingUnplacedId) {
        const res = placeUnplacedBottle(cellar, placingUnplacedId, {
          zoneName,
          ligne,
          colonne,
        });
        if (res.placed) {
          setCellar(res.data);
          notify(`Bouteille placée en ${zoneName} · L${ligne} C${colonne}.`);
        }
        setPlacingUnplacedId(null);
        return;
      }

      // Open Add Wine / Place Unplaced modal for this slot
      setEditingWine(null);
      setTargetEmptySlot({ zoneName, ligne, colonne });
      setAutoFocusGemini(false);
      setWineModalOpen(true);
    },
    [movingMultiSlots, multiMoveMode, selectionMode, movingSlot, placingUnplacedId, cellar, notify]
  );

  const handleStartMove = useCallback((slot: CellarSlot) => {
    setSelectedWineId(null);
    setSelectedSlot(null);
    setPlacingUnplacedId(null);
    setMovingSlot(slot);
    navigateToTab('cave');
    setActiveZoneName(slot.zoneName);
    notify('Sélectionnez maintenant une case vide de destination.', 'info');
  }, [notify, navigateToTab]);

  const handleLocateOnPlan = useCallback(
    (wine: Wine) => {
      const matchingSlots = cellar.slots.filter((s) => s.idVin === wine.idVin);
      const firstSlot = matchingSlots[0];
      if (!firstSlot) {
        notify(`« ${wine.nom} » n’est pas encore placé sur le plan.`, 'info');
        setSelectedWineId(wine.idVin);
        setSelectedSlot(null);
        return;
      }
      setMovingSlot(null);
      setPlacingUnplacedId(null);
      setSelectedWineId(null);
      setSelectedSlot(null);
      setActiveZoneName(firstSlot.zoneName);
      setHighlightedWineId(wine.idVin);
      navigateToTab('cave');
      const qty = matchingSlots.length;
      notify(
        `${qty} ${qty > 1 ? 'bouteilles localisées' : 'bouteille localisée'} dans ${firstSlot.zoneName}.`,
        'info'
      );
    },
    [cellar.slots, navigateToTab, notify]
  );

  const handleOpenAddWineHeader = () => {
    setEditingWine(null);
    setTargetEmptySlot(null);
    setAutoFocusGemini(false);
    setWineModalOpen(true);
  };

  const handleEditWine = (wine: Wine) => {
    setSelectedWineId(null);
    setSelectedSlot(null);
    setEditingWine(wine);
    setTargetEmptySlot(null);
    setAutoFocusGemini(false);
    setWineModalOpen(true);
  };

  const handleEnrichWine = (wine: Wine) => {
    setSelectedWineId(null);
    setSelectedSlot(null);
    setEditingWine(wine);
    setTargetEmptySlot(null);
    setAutoFocusGemini(true);
    setWineModalOpen(true);
  };

  const handleSaveWine = (
    wine: Wine,
    targetSlot?: { zoneName: string; ligne: number; colonne: number } | null
  ) => {
    const isEdit = cellar.wines.some((w) => w.idVin === wine.idVin);
    const existingPlacedCount = isEdit
      ? cellar.slots.filter((s) => s.idVin === wine.idVin).length
      : 0;
    const stockShortfall = isEdit ? existingPlacedCount - wine.stock : 0;

    if (stockShortfall > 0) {
      const safeWine: Wine = { ...wine, stock: existingPlacedCount };
      const next = upsertWine(cellar, safeWine, targetSlot ?? undefined);
      setCellar(next);
      setWineModalOpen(false);
      setEditingWine(null);
      setTargetEmptySlot(null);
      const savedWine = next.wines.find((w) => w.idVin === wine.idVin) ?? safeWine;
      setPendingConsume({ wine: savedWine, initialCount: stockShortfall });
      notify(
        `Fiche enregistrée — choisissez les ${stockShortfall} ${stockShortfall > 1 ? 'bouteilles' : 'bouteille'} à sortir des casiers.`,
        'info'
      );
      return;
    }

    const next = upsertWine(cellar, wine, targetSlot ?? undefined);
    setCellar(next);
    setWineModalOpen(false);
    setEditingWine(null);
    setTargetEmptySlot(null);
    notify(
      isEdit
        ? `Fiche de « ${wine.nom} » mise à jour.`
        : targetSlot
          ? `« ${wine.nom} » ajouté en ${targetSlot.zoneName} · L${targetSlot.ligne} C${targetSlot.colonne}.`
          : `« ${wine.nom} » ajouté à la cave.`
    );
  };

  const handleSaveVoiceWine = (wine: Wine, selectedSlots: SlotCoord[], existingWineId?: string) => {
    if (existingWineId) {
      const existing = cellar.wines.find((w) => w.idVin === existingWineId);
      const res = restockWine(cellar, existingWineId, wine.stock, selectedSlots);
      setCellar(res.data);
      setVoiceModalOpen(false);
      if (selectedSlots.length > 0) {
        setActiveZoneName(selectedSlots[0].zoneName);
        setHighlightedWineId(existingWineId);
        navigateToTab('cave');
      }
      notify(
        `+${wine.stock} ${wine.stock > 1 ? 'bouteilles ajoutées' : 'bouteille ajoutée'} à « ${existing?.nom ?? wine.nom} ».`
      );
      return;
    }

    const next = upsertWine(cellar, wine, selectedSlots);
    setCellar(next);
    setVoiceModalOpen(false);

    if (selectedSlots.length > 0) {
      setActiveZoneName(selectedSlots[0].zoneName);
      setHighlightedWineId(wine.idVin);
      navigateToTab('cave');
      const unplacedCount = Math.max(0, wine.stock - selectedSlots.length);
      notify(
        unplacedCount > 0
          ? `${selectedSlots.length} bouteille(s) de « ${wine.nom} » placée(s) en ${selectedSlots[0].zoneName} (${unplacedCount} à placer).`
          : `${selectedSlots.length} ${selectedSlots.length > 1 ? 'bouteilles' : 'bouteille'} de « ${wine.nom} » ajoutée(s) en ${selectedSlots[0].zoneName}.`
      );
    } else {
      notify(`« ${wine.nom} » (${wine.stock}) ajouté aux bouteilles à placer.`);
    }
  };

  const handleSaveScannedBatch = (entries: BatchSaveEntry[]) => {
    const summary = applyBatchScanToCellar(cellar, entries);
    setCellar(summary.data);
    setScanModalOpen(false);

    if (summary.firstPlacedZoneName) {
      setActiveZoneName(summary.firstPlacedZoneName);
      if (summary.highlightedWineIds[0]) {
        setHighlightedWineId(summary.highlightedWineIds[0]);
      }
      navigateToTab('cave');
    }

    if (summary.totalUnplaced > 0) {
      notify(
        `${summary.totalPlaced} bouteille(s) placée(s) (${summary.wineReferencesAffected} réf.) et ${summary.totalUnplaced} à placer.`
      );
    } else if (summary.wineReferencesAffected > 1) {
      notify(
        `${summary.totalPlaced} bouteilles ajoutées (${summary.wineReferencesAffected} références) en ${summary.firstPlacedZoneName}.`
      );
    } else {
      const onlyName = entries[0]?.wine.nom ?? 'Vin';
      notify(
        `${summary.totalPlaced} ${summary.totalPlaced > 1 ? 'bouteilles' : 'bouteille'} de « ${onlyName} » ajoutée(s) en ${summary.firstPlacedZoneName}.`
      );
    }
  };

  const handleDeleteWine = (wine: Wine) => {
    setCellar(deleteWineReference(cellar, wine.idVin));
    setSelectedWineId(null);
    setSelectedSlot(null);
    notify(`Référence « ${wine.nom} » supprimée.`);
  };

  const handleUpdateWinePhoto = useCallback(
    (
      wine: Wine,
      photoUrl: string,
      photoSource: 'manual' | 'web' | 'studio' = 'manual',
      photoSourceDomain?: string
    ) => {
      setCellar((prev) =>
        upsertWine(prev, {
          ...wine,
          photoUrl: photoUrl || undefined,
          photoSource: photoUrl ? photoSource : undefined,
          photoSourceDomain: photoUrl ? photoSourceDomain : undefined,
        })
      );
      notify(`Vraie photo enregistrée pour « ${wine.nom} ».`);
    },
    [notify]
  );

  const handlePlaceFromModal = (
    unplacedId: string,
    targetSlot: { zoneName: string; ligne: number; colonne: number }
  ) => {
    const res = placeUnplacedBottle(cellar, unplacedId, targetSlot);
    if (res.placed) {
      setCellar(res.data);
      notify(`Bouteille placée en ${targetSlot.zoneName} · L${targetSlot.ligne} C${targetSlot.colonne}.`);
    }
    setWineModalOpen(false);
    setTargetEmptySlot(null);
  };

  const handleSaveZone = (zone: CellarZone, previousName?: string) => {
    const next = upsertCellarZone(cellar, zone, previousName);
    setCellar(next);
    setActiveZoneName(zone.nom);
    setZoneModalOpen(false);
    setEditingZone(null);
    notify(`Casier « ${zone.nom} » enregistré (${zone.lignes}×${zone.colonnes}).`);
  };

  const handleDeleteZone = (zoneId: string) => {
    const zone = cellar.zones.find((z) => z.id === zoneId);
    const next = deleteCellarZone(cellar, zoneId);
    setCellar(next);
    setZoneModalOpen(false);
    setEditingZone(null);
    if (zone) {
      notify(`Casier « ${zone.nom} » supprimé ; ses bouteilles sont à placer.`);
    }
  };

  const handleImportResult = (data: CellarData, summary: ImportSummary) => {
    setCellar(data);
    if (data.zones[0]) setActiveZoneName(data.zones[0].nom);
    setHighlightedWineId(null);
    notify(
      `Import PLOC réussi : ${summary.referencesImported} réf., ${summary.bottlesPlaced} placées, ${summary.bottlesUnplaced} à placer.`
    );
  };

  const handleRestoreJson = (data: CellarData) => {
    setCellar(data);
    if (data.zones[0]) setActiveZoneName(data.zones[0].nom);
    notify('Sauvegarde JSON restaurée.');
  };

  const handleResetDemo = () => {
    const demo = createSeedCellar();
    setCellar(demo);
    setActiveZoneName(demo.zones[0]?.nom ?? '');
    setHighlightedWineId(null);
    notify('Cave de démonstration rechargée.', 'info');
  };

  const handleClearAll = () => {
    const empty = createEmptyCellar();
    setCellar(empty);
    setActiveZoneName(empty.zones[0]?.nom ?? '');
    setHighlightedWineId(null);
    notify('Cave vidée.', 'info');
  };

  const handleRepairEncoding = useCallback(() => {
    const { data, fixedCount } = repairCellarEncoding(cellar);
    if (fixedCount === 0) {
      notify('Aucun caractère spécial corrompu détecté.', 'info');
      return;
    }
    setCellar(data);
    notify(`${fixedCount} champ(s) avec caractères spéciaux corrigés.`);
  }, [cellar, notify]);

  const handleBackfillFromCsv = useCallback(
    (csvText: string, fileName: string, mapEstimationToPurchasePrice = false) => {
      try {
        const { data: repaired } = repairCellarEncoding(cellar);
        const bf = backfillCellarFromVinsCsv(repaired, csvText, {
          mapEstimationToPurchasePrice,
        });
        if (bf.winesUpdated === 0) {
          notify(
            bf.winesMatched > 0
              ? `Toutes les données disponibles dans ${fileName} sont déjà renseignées (${bf.winesMatched} référence(s) vérifiée(s)).`
              : `Aucune référence de votre cave actuelle ne correspond à ${fileName}.`,
            'info'
          );
          return;
        }
        setCellar(bf.data);
        const parts: string[] = [];
        if (bf.vintagesFilled > 0) parts.push(`${bf.vintagesFilled} millésime(s)`);
        if (bf.purchasePricesFilled > 0) parts.push(`${bf.purchasePricesFilled} prix d’achat`);
        parts.push(`${bf.fieldsFilled} champ(s) remplis`);
        notify(`${bf.winesUpdated} vin(s) complété(s) depuis ${fileName} (${parts.join(', ')}).`);
      } catch (err) {
        notify(
          err instanceof Error ? err.message : 'Erreur lors de la synchronisation depuis le CSV.',
          'error'
        );
      }
    },
    [cellar, notify]
  );

  const handleCancelBatchEnrich = useCallback(() => {
    cancelBatchRef.current = true;
  }, []);

  const handleCancelBatchPhotos = useCallback(() => {
    cancelPhotoBatchRef.current = true;
  }, []);

  const handleCancelBatchPrices = useCallback(() => {
    cancelPriceBatchRef.current = true;
  }, []);

  const handleRefreshSingleWinePrice = useCallback(
    async (wine: Wine) => {
      if (refreshingSinglePriceId) return;
      setRefreshingSinglePriceId(wine.idVin);
      try {
        const hit = await fetchSingleWineMarketPrice(wine);
        if (!hit) {
          notify(`Aucune offre caviste exacte trouvée en ligne pour ${wine.nom}.`, 'info');
          return;
        }
        setCellar((prev) => ({
          ...prev,
          updatedAt: new Date().toISOString(),
          wines: prev.wines.map((w) =>
            w.idVin !== wine.idVin
              ? w
              : {
                  ...w,
                  estimation: hit.priceEur,
                  estimationSourceLabel: hit.sourceLabel,
                  estimationSourceUrl: hit.sourceUrl,
                  estimationUpdatedAt: hit.checkedAt,
                  estimationOffersCount: hit.offerCount,
                }
          ),
        }));
        const deltaText =
          wine.prixAchat !== null && wine.prixAchat !== undefined && wine.prixAchat > 0
            ? ` (${formatSignedEuro(hit.priceEur - wine.prixAchat)} vs achat)`
            : '';
        notify(`Estimation mise à jour : ${formatEuro(hit.priceEur)}${deltaText} · ${hit.sourceLabel}`);
      } catch (err) {
        notify(
          err instanceof Error ? err.message : 'Erreur lors de la recherche du prix en ligne.',
          'error'
        );
      } finally {
        setRefreshingSinglePriceId(null);
      }
    },
    [refreshingSinglePriceId, notify]
  );

  const handleRunBatchPrices = useCallback(
    async (onlyWithPurchasePrice = true) => {
      if (priceBatchRunning) return;
      const inStock = cellar.wines.filter((w) => w.stock > 0);
      const targets = onlyWithPurchasePrice
        ? inStock.filter((w) => w.prixAchat !== null && w.prixAchat !== undefined && w.prixAchat > 0)
        : inStock;

      if (targets.length === 0) {
        notify(
          onlyWithPurchasePrice
            ? 'Aucune référence en stock ne dispose d’un prix d’achat renseigné.'
            : 'Aucune bouteille en stock à actualiser.',
          'info'
        );
        return;
      }

      cancelPriceBatchRef.current = false;
      setPriceBatchRunning(true);
      setPriceBatchProgress({ done: 0, total: targets.length });

      const CHUNK_SIZE = 4;
      let foundTotal = 0;
      let failedChunks = 0;

      try {
        for (let i = 0; i < targets.length; i += CHUNK_SIZE) {
          if (cancelPriceBatchRef.current) {
            notify(`Actualisation interrompue (${foundTotal} estimation(s) mise(s) à jour).`, 'info');
            break;
          }
          const chunk = targets.slice(i, i + CHUNK_SIZE);
          try {
            const results = await autoFetchWineMarketPrices(chunk);
            const hitMap = new Map(results.map((r) => [r.idVin, r]));
            if (hitMap.size > 0) {
              setCellar((prev) => ({
                ...prev,
                updatedAt: new Date().toISOString(),
                wines: prev.wines.map((w) => {
                  const hit = hitMap.get(w.idVin);
                  if (!hit) return w;
                  return {
                    ...w,
                    estimation: hit.priceEur,
                    estimationSourceLabel: hit.sourceLabel,
                    estimationSourceUrl: hit.sourceUrl,
                    estimationUpdatedAt: hit.checkedAt,
                    estimationOffersCount: hit.offerCount,
                  };
                }),
              }));
            }
            foundTotal += results.length;
          } catch {
            failedChunks++;
          }

          setPriceBatchProgress({
            done: Math.min(targets.length, i + chunk.length),
            total: targets.length,
          });
        }

        if (!cancelPriceBatchRef.current) {
          if (foundTotal > 0) {
            const missed = Math.max(0, targets.length - foundTotal);
            notify(
              missed > 0
                ? `${foundTotal} estimation(s) actualisée(s) depuis les cavistes en ligne (${missed} introuvable(s)).`
                : `${foundTotal} estimation(s) actualisée(s) depuis les cavistes en ligne.`
            );
          } else if (failedChunks > 0) {
            notify('Erreur réseau pendant l’actualisation des prix. Réessayez dans un instant.', 'error');
          } else {
            notify('Aucune offre caviste exacte trouvée pour cette sélection.', 'info');
          }
        }
      } finally {
        setPriceBatchRunning(false);
        setPriceBatchProgress(null);
        cancelPriceBatchRef.current = false;
      }
    },
    [priceBatchRunning, cellar.wines, notify]
  );

  const handleRunBatchPhotos = useCallback(
    async (overwriteExisting = false) => {
      if (photoBatchRunning) return;
      const targets = overwriteExisting
        ? cellar.wines
        : cellar.wines.filter((w) => !hasRealBottlePhoto(w));

      const listToProcess = targets.length > 0 ? targets : cellar.wines;
      if (listToProcess.length === 0) {
        notify('Aucun vin dans la cave.', 'info');
        return;
      }

      cancelPhotoBatchRef.current = false;
      setPhotoBatchRunning(true);
      setPhotoBatchProgress({ done: 0, total: listToProcess.length });

      const CHUNK_SIZE = 4;
      let foundTotal = 0;
      let failedChunks = 0;

      try {
        for (let i = 0; i < listToProcess.length; i += CHUNK_SIZE) {
          if (cancelPhotoBatchRef.current) {
            notify(`Récupération interrompue (${foundTotal} vraies photos enregistrées).`, 'info');
            break;
          }
          const chunk = listToProcess.slice(i, i + CHUNK_SIZE);
          try {
            const results = await autoFetchRealBottlePhotos(chunk);
            const hitMap = new Map(results.map((r) => [r.idVin, r]));

            if (hitMap.size > 0) {
              setCellar((prev) => ({
                ...prev,
                updatedAt: new Date().toISOString(),
                wines: prev.wines.map((w) => {
                  const hit = hitMap.get(w.idVin);
                  if (!hit) return w;
                  return {
                    ...w,
                    photoUrl: hit.dataUrl,
                    photoSource: 'web',
                    photoSourceDomain: hit.sourceDomain || undefined,
                  };
                }),
              }));
            }
            foundTotal += results.length;
          } catch {
            failedChunks++;
          }

          setPhotoBatchProgress({
            done: Math.min(listToProcess.length, i + chunk.length),
            total: listToProcess.length,
          });
        }

        if (!cancelPhotoBatchRef.current) {
          if (foundTotal > 0) {
            const remaining = Math.max(0, listToProcess.length - foundTotal);
            notify(
              remaining > 0
                ? `${foundTotal} vraie(s) photo(s) enregistrée(s). ${remaining} référence(s) restent à choisir manuellement dans Outils.`
                : `${foundTotal} vraie(s) photo(s) d’étiquette enregistrée(s) localement.`
            );
          } else if (failedChunks > 0) {
            notify('Erreur réseau pendant la récupération des photos. Réessayez dans un instant.', 'error');
          } else {
            notify('Aucune nouvelle photo exacte trouvée. Utilisez le choix manuel ou importez vos photos dans Outils.', 'info');
          }
        }
      } finally {
        setPhotoBatchRunning(false);
        setPhotoBatchProgress(null);
        cancelPhotoBatchRef.current = false;
      }
    },
    [photoBatchRunning, cellar.wines, notify]
  );

  const handleRunBatchEnrich = useCallback(
    async (overwriteExisting = false) => {
      if (batchRunning) return;
      const targets = overwriteExisting
        ? cellar.wines
        : cellar.wines.filter(isWineIncomplete);

      const listToProcess = targets.length > 0 ? targets : cellar.wines;
      if (listToProcess.length === 0) {
        notify('Aucun vin à enrichir.', 'info');
        return;
      }

      cancelBatchRef.current = false;
      setBatchRunning(true);
      setBatchProgress({ done: 0, total: listToProcess.length });

      const CHUNK_SIZE = 15;
      let enrichedTotal = 0;

      try {
        for (let i = 0; i < listToProcess.length; i += CHUNK_SIZE) {
          if (cancelBatchRef.current) {
            notify(`Enrichissement interrompu (${enrichedTotal} fiches mises à jour).`, 'info');
            break;
          }
          const chunk = listToProcess.slice(i, i + CHUNK_SIZE);
          const results = await enrichWinesBatchWithGemini(chunk);
          const resultMap = new Map(results.map((r) => [r.idVin, r]));

          setCellar((prev) => {
            const nextWines = prev.wines.map((w) => {
              const hit = resultMap.get(w.idVin);
              if (!hit) return w;
              return mergeBatchEnrichment(w, hit, overwriteExisting);
            });
            return {
              ...prev,
              updatedAt: new Date().toISOString(),
              wines: nextWines,
            };
          });

          enrichedTotal += results.length;
          setBatchProgress({
            done: Math.min(listToProcess.length, i + chunk.length),
            total: listToProcess.length,
          });
        }

        if (!cancelBatchRef.current) {
          notify(`${enrichedTotal} fiche(s) complétée(s) avec Gemini.`);
        }
      } catch (err) {
        notify(
          err instanceof Error ? err.message : 'Erreur lors de l’enrichissement par lot.',
          'error'
        );
      } finally {
        setBatchRunning(false);
        setBatchProgress(null);
      }
    },
    [batchRunning, cellar.wines, notify]
  );

  return (
    <div className="min-h-screen bg-cellar-bg text-cellar-text flex flex-col">
      {/* Top Bar Contract: [Brand] — [5 single-line nav links] — [Actions] */}
      <header className="sticky top-0 z-30 h-14 md:h-16 bg-cellar-bg border-b border-cellar-border-soft">
        <div className="max-w-7xl mx-auto h-full px-4 md:px-8 flex items-center justify-between gap-4 md:gap-8">
          {/* Zone 1: Single wordmark */}
          <button
            type="button"
            onClick={() => navigateToTab('cave')}
            className="font-serif text-[22px] sm:text-[26px] font-medium tracking-tight text-cellar-text whitespace-nowrap shrink-0 cursor-pointer"
          >
            GusdarkCellar
          </button>

          {/* Zone 2: Desktop 5-tab navigation */}
          <nav aria-label="Navigation principale" className="hidden md:flex items-center gap-8">
            {NAV_ITEMS.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigateToTab(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`relative py-1 text-[13px] font-medium tracking-wide transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active ? 'text-cellar-text' : 'text-cellar-muted hover:text-cellar-text'
                  }`}
                >
                  {item.label}
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute left-0 right-0 -bottom-[2px] h-[1.5px] bg-cellar-gold rounded-full"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Theme switch, Voice command & primary CTA */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={toggleTheme}
              aria-pressed={theme === 'dark'}
              aria-label={theme === 'dark' ? 'Passer en mode jour' : 'Passer en mode nuit'}
              title={theme === 'dark' ? 'Mode jour (Pierre de Tuffeau)' : 'Mode nuit (Salon Nocturne)'}
              data-testid="theme-toggle"
              className="min-h-[40px] min-w-[40px] rounded-full border border-cellar-border bg-cellar-surface hover:bg-cellar-elevated text-cellar-gold inline-flex items-center justify-center transition-colors shrink-0 cursor-pointer"
            >
              {theme === 'dark' ? (
                <Sun className="w-4 h-4 shrink-0" aria-hidden="true" />
              ) : (
                <Moon className="w-4 h-4 shrink-0" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setVoiceModalOpen(true)}
              aria-label="Commande vocale : ajouter ou sortir des bouteilles"
              title="Commande vocale (ajouter ou supprimer)"
              className="min-h-[40px] min-w-[40px] md:px-3.5 rounded-full border border-cellar-border bg-cellar-surface hover:border-cellar-gold/55 hover:bg-cellar-elevated text-xs font-medium text-cellar-gold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Mic className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">Voix</span>
            </button>
            <button
              type="button"
              onClick={() => setScanModalOpen(true)}
              aria-label="Scanner une ou plusieurs étiquettes en photo"
              title="Scanner une étiquette (photo)"
              data-testid="header-scan-btn"
              className="min-h-[40px] min-w-[40px] md:px-3.5 rounded-full border border-cellar-border bg-cellar-surface hover:border-cellar-gold/55 hover:bg-cellar-elevated text-xs font-medium text-cellar-gold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Camera className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">Scan</span>
            </button>
            <button
              type="button"
              onClick={handleOpenAddWineHeader}
              className="min-h-[40px] px-4 rounded-full bg-cellar-bordeaux hover:bg-cellar-bordeaux-hover text-xs font-medium text-[#fffaf5] inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">Ajouter un vin</span>
              <span className="sm:hidden">Vin</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 md:px-8 pt-7 md:pt-10 pb-24 md:pb-16">

        {activeTab === 'cave' && (
          <CaveView
            zones={cellar.zones}
            slots={cellar.slots}
            winesById={winesById}
            unplaced={cellar.unplaced}
            activeZoneName={activeZoneName}
            viewMode={viewMode}
            highlightedWineId={highlightedWineId}
            movingSlot={movingSlot}
            placingUnplacedId={placingUnplacedId}
            selectionMode={selectionMode}
            selectedSlotKeys={selectedSlotKeys}
            movingMultiSlots={movingMultiSlots}
            multiMoveMode={multiMoveMode}
            multiMoveTargetKeys={multiMoveTargetKeys}
            multiMoveError={multiMoveError}
            onChangeViewMode={handleChangeViewMode}
            onSelectZone={setActiveZoneName}
            onOpenNewZone={handleOpenNewZone}
            onOpenEditZone={handleOpenEditZone}
            onClickOccupiedSlot={handleClickOccupiedSlot}
            onLongPressOccupiedSlot={handleLongPressOccupiedSlot}
            onClickEmptySlot={handleClickEmptySlot}
            onCancelMove={handleCancelMove}
            onStartPlaceUnplaced={handleStartPlaceUnplaced}
            onCancelPlaceUnplaced={handleCancelPlaceUnplaced}
            onClearHighlight={handleClearHighlight}
            onToggleSelectionMode={handleToggleSelectionMode}
            onClearSelection={handleClearSelection}
            onStartMultiMove={handleStartMultiMove}
            onChangeMultiMoveMode={handleChangeMultiMoveMode}
            onConfirmManualMultiMove={handleConfirmManualMultiMove}
            onRequestMultiRemove={handleRequestMultiRemove}
          />
        )}

        <div className={activeTab === 'recherche' ? '' : 'hidden'}>
          <SearchView
            wines={cellar.wines}
            slots={cellar.slots}
            zones={cellar.zones}
            unplaced={cellar.unplaced}
            filterPreset={wineFilterPreset}
            onClearFilterPreset={handleClearFilterPreset}
            onSelectWine={handleSelectWineFromSearch}
            onLocateOnPlan={handleLocateOnPlan}
            onConsumeOne={handleConsumeOne}
            onRegisterBackHandler={handleRegisterSearchBack}
          />
        </div>

        <Suspense
          fallback={
            <div className="py-16 text-center text-xs text-cellar-muted">Chargement…</div>
          }
        >
          {activeTab === 'sommelier' && (
            <SommelierView
              cellar={cellar}
              winesById={winesById}
              onLocateWine={handleLocateOnPlan}
              onConsumeWine={(wine) => handleConsumeOne(wine)}
            />
          )}

          {activeTab === 'stats' && (
            <StatsView
              cellar={cellar}
              onOpenZoneRack={(zoneName) => {
                setActiveZoneName(zoneName);
                handleChangeViewMode('rack');
                navigateToTab('cave');
              }}
              onFilterByZoneColor={(zoneName, color) => {
                setWineFilterPreset({ zone: zoneName, color: color ?? '', nonce: Date.now() });
                navigateToTab('recherche');
              }}
              onFilterByColor={(color: WineColor) => {
                setWineFilterPreset({ color, nonce: Date.now() });
                navigateToTab('recherche');
              }}
              onFilterByMaturity={(maturity: MaturityStatus) => {
                setWineFilterPreset({ maturity, nonce: Date.now() });
                navigateToTab('recherche');
              }}
              onSelectWine={(wine) => {
                setSelectedWineId(wine.idVin);
                setSelectedSlot(cellar.slots.find((s) => s.idVin === wine.idVin) ?? null);
              }}
              onRestoreConsumed={handleRestoreConsumed}
              onUpdateConsumed={handleUpdateConsumed}
              priceBatchRunning={priceBatchRunning}
              priceBatchProgress={priceBatchProgress}
              onRunBatchPrices={handleRunBatchPrices}
              onCancelBatchPrices={handleCancelBatchPrices}
            />
          )}

          {activeTab === 'outils' && (
            <ToolsView
              cellar={cellar}
              incompleteCount={incompleteCount}
              batchRunning={batchRunning}
              batchProgress={batchProgress}
              missingRealPhotosCount={missingRealPhotosCount}
              photoBatchRunning={photoBatchRunning}
              photoBatchProgress={photoBatchProgress}
              onImportResult={handleImportResult}
              onRestoreJson={handleRestoreJson}
              onResetDemo={handleResetDemo}
              onClearAll={handleClearAll}
              onRunBatchEnrich={handleRunBatchEnrich}
              onCancelBatchEnrich={handleCancelBatchEnrich}
              onRunBatchPhotos={handleRunBatchPhotos}
              onCancelBatchPhotos={handleCancelBatchPhotos}
              onOpenRealPhotoPicker={(wine) => setPickerWine(wine)}
              onUpdateWinePhoto={handleUpdateWinePhoto}
              onRepairEncoding={handleRepairEncoding}
              onBackfillFromCsv={handleBackfillFromCsv}
              onNotify={notify}
            />
          )}
        </Suspense>
      </main>

      {/* Mobile Fixed Bottom Navigation (5 tabs, <= 64px height so top+bottom <= 15% of 844px) */}
      <nav
        aria-label="Navigation mobile"
        className="md:hidden fixed bottom-0 left-0 right-0 z-30 bg-cellar-bg border-t border-cellar-border-soft pb-safe"
      >
        <div className="grid grid-cols-5 h-16">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateToTab(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                  active ? 'text-cellar-gold' : 'text-cellar-muted'
                }`}
              >
                <Icon className="w-5 h-5" aria-hidden="true" />
                <span className="text-[10px] font-medium leading-none">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Slide-over / Bottom-sheet Bottle Detail Drawer */}
      <BottleDrawer
        wine={selectedWine}
        slot={selectedSlot}
        matchingSlotCount={selectedWineSlots.length}
        matchingZonesSummary={selectedZonesSummary}
        producer={selectedProducer}
        onClose={() => {
          setSelectedWineId(null);
          setSelectedSlot(null);
        }}
        onLocateInRacks={handleLocateOnPlan}
        onConsume={handleConsumeOne}
        onRestock={handleRestockWine}
        onStartMove={handleStartMove}
        onEnrich={handleEnrichWine}
        onEdit={handleEditWine}
        onDelete={handleDeleteWine}
        onUpdatePhoto={handleUpdateWinePhoto}
        onOpenRealPhotoPicker={(wine) => setPickerWine(wine)}
        onRefreshPrice={handleRefreshSingleWinePrice}
        refreshingPrice={selectedWine ? refreshingSinglePriceId === selectedWine.idVin : false}
      />

      {/* Voice modal eagerly loaded so mic access runs synchronously inside user gesture */}
      <VoiceAddModal
        open={voiceModalOpen}
        zones={cellar.zones}
        slots={cellar.slots}
        winesById={winesById}
        defaultZoneName={activeZoneName}
        onClose={() => setVoiceModalOpen(false)}
        onConfirmSave={handleSaveVoiceWine}
        onRequestConsume={({ wine, quantity, preferredZoneName, transcript }) => {
          setVoiceModalOpen(false);
          setPendingConsume({
            wine,
            initialCount: quantity,
            preferredZoneName,
            voiceCommandTranscript: transcript,
          });
        }}
      />

      {/* Photo scan modal eagerly loaded so camera permission runs synchronously inside user gesture */}
      <PhotoScanModal
        open={scanModalOpen}
        zones={cellar.zones}
        slots={cellar.slots}
        winesById={winesById}
        defaultZoneName={activeZoneName}
        onClose={() => setScanModalOpen(false)}
        onConfirmSaveBatch={handleSaveScannedBatch}
      />

      {/* Multi-bottle removal confirmation modal */}
      <BatchRemoveConfirmModal
        open={batchRemoveOpen}
        selectedSlots={selectedSlotsList}
        winesById={winesById}
        onClose={() => setBatchRemoveOpen(false)}
        onConfirm={handleConfirmMultiRemove}
      />

      {/* Modals lazy-loaded only when opened to keep initial load and memory lean */}
      <Suspense fallback={null}>
        {wineModalOpen && (
          <WineFormModal
            open={wineModalOpen}
            initialWine={editingWine}
            targetSlot={targetEmptySlot}
            unplacedBottles={cellar.unplaced}
            winesById={winesById}
            autoFocusGemini={autoFocusGemini}
            onClose={() => {
              setWineModalOpen(false);
              setEditingWine(null);
              setTargetEmptySlot(null);
            }}
            onSaveWine={handleSaveWine}
            onPlaceUnplaced={handlePlaceFromModal}
            onIncrementExisting={handleIncrementExistingWine}
          />
        )}

        {zoneModalOpen && (
          <ZoneModal
            open={zoneModalOpen}
            zone={editingZone}
            canDelete={cellar.zones.length > 1}
            onClose={() => {
              setZoneModalOpen(false);
              setEditingZone(null);
            }}
            onSave={handleSaveZone}
            onDelete={handleDeleteZone}
          />
        )}

        {pickerWine && (
          <RealPhotoPickerModal
            open={Boolean(pickerWine)}
            wine={pickerWine}
            onClose={() => setPickerWine(null)}
            onSelectPhoto={(dataUrl, domain) => {
              if (pickerWine) {
                handleUpdateWinePhoto(pickerWine, dataUrl, 'web', domain || undefined);
              }
              setPickerWine(null);
            }}
          />
        )}

        {pendingConsume && (
          <ConsumeConfirmModal
            open={Boolean(pendingConsume)}
            wine={livePendingWine}
            preferredSlot={pendingConsume?.preferredSlot}
            preferredZoneName={pendingConsume?.preferredZoneName}
            initialCount={pendingConsume?.initialCount}
            voiceCommandTranscript={pendingConsume?.voiceCommandTranscript}
            zones={cellar.zones}
            slots={cellar.slots}
            winesById={winesById}
            onClose={() => setPendingConsume(null)}
            onConfirm={handleConfirmConsume}
          />
        )}
      </Suspense>

      {/* Toast Notifications */}
      <ToastHost toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
