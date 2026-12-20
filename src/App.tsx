/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  LayoutGrid,
  Search,
  Sparkles,
  BarChart3,
  Wrench,
  Plus,
} from 'lucide-react';
import type {
  AppTab,
  CellarData,
  CellarSlot,
  CellarZone,
  ImportSummary,
  Producer,
  Wine,
} from './types/cellar';
import { createEmptyCellar, createSeedCellar } from './data/seedCellar';
import { loadCellarData, saveCellarData } from './utils/storage';
import { repairCellarEncoding } from './utils/plocParser';
import { countIncompleteWines, isWineIncomplete, mergeBatchEnrichment } from './utils/enrichment';
import { enrichWinesBatchWithGemini } from './utils/geminiClient';
import {
  consumeOneBottle,
  deleteCellarZone,
  deleteWineReference,
  moveBottleSlot,
  placeUnplacedBottle,
  upsertCellarZone,
  upsertWine,
} from './utils/cellarActions';
import { CaveView, type CaveViewMode } from './components/CaveView';
import { SearchView } from './components/SearchView';
import { SommelierView } from './components/SommelierView';
import { StatsView } from './components/StatsView';
import { ToolsView } from './components/ToolsView';
import { BottleDrawer } from './components/BottleDrawer';
import { WineFormModal } from './components/WineFormModal';
import { ZoneModal } from './components/ZoneModal';
import { ToastHost, type ToastItem, type ToastKind } from './components/ToastHost';

const NAV_ITEMS: Array<{ id: AppTab; label: string; icon: typeof LayoutGrid }> = [
  { id: 'cave', label: 'Cave', icon: LayoutGrid },
  { id: 'recherche', label: 'Recherche', icon: Search },
  { id: 'sommelier', label: 'Sommelier', icon: Sparkles },
  { id: 'stats', label: 'Stats', icon: BarChart3 },
  { id: 'outils', label: 'Outils', icon: Wrench },
];

export default function App() {
  const [cellar, setCellar] = useState<CellarData>(() => createSeedCellar());
  const [hydrated, setHydrated] = useState(false);
  const [activeTab, setActiveTab] = useState<AppTab>('cave');
  const [activeZoneName, setActiveZoneName] = useState('Casier droite');
  const [viewMode, setViewMode] = useState<CaveViewMode>(() => {
    try {
      return localStorage.getItem('caveau_view_mode') === 'grid' ? 'grid' : 'rack';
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

  // Batch AI enrichment state
  const [batchRunning, setBatchRunning] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number } | null>(null);
  const cancelBatchRef = useRef(false);

  // Toasts
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const notify = useCallback((message: string, kind: ToastKind = 'success') => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { id, message, kind }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Load persisted data from IndexedDB / localStorage on boot (auto-repairing any prior mojibake)
  useEffect(() => {
    let active = true;
    loadCellarData().then((stored) => {
      if (!active) return;
      if (stored) {
        const { data: cleaned, fixedCount } = repairCellarEncoding(stored);
        setCellar(cleaned);
        if (cleaned.zones[0]) setActiveZoneName(cleaned.zones[0].nom);
        if (fixedCount > 0) {
          saveCellarData(cleaned);
        }
      }
      setHydrated(true);
    });
    return () => {
      active = false;
    };
  }, []);

  // Persist changes whenever cellar updates after hydration
  useEffect(() => {
    if (!hydrated) return;
    saveCellarData(cellar);
  }, [cellar, hydrated]);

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

  const selectedWine = selectedWineId ? winesById.get(selectedWineId) ?? null : null;
  const selectedProducer = selectedWine?.idContact
    ? producersById.get(selectedWine.idContact)
    : undefined;

  // Handlers
  const handleConsumeOne = useCallback(
    (wine: Wine, slot?: CellarSlot) => {
      const result = consumeOneBottle(
        cellar,
        wine.idVin,
        slot
          ? { zoneName: slot.zoneName, ligne: slot.ligne, colonne: slot.colonne }
          : undefined
      );
      setCellar(result.data);
      notify(`1 bouteille de « ${wine.nom} » sortie de la cave.`);
      // Close drawer if the exact slot was removed or stock reached 0
      const updatedWine = result.data.wines.find((w) => w.idVin === wine.idVin);
      if (slot || !updatedWine || updatedWine.stock <= 0) {
        setSelectedWineId(null);
        setSelectedSlot(null);
      }
    },
    [cellar, notify]
  );

  const handleClickOccupiedSlot = useCallback(
    (slot: CellarSlot) => {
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
    [movingSlot, placingUnplacedId, notify]
  );

  const handleClickEmptySlot = useCallback(
    (zoneName: string, ligne: number, colonne: number) => {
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
    [movingSlot, placingUnplacedId, cellar, notify]
  );

  const handleStartMove = useCallback((slot: CellarSlot) => {
    setSelectedWineId(null);
    setSelectedSlot(null);
    setPlacingUnplacedId(null);
    setMovingSlot(slot);
    setActiveTab('cave');
    setActiveZoneName(slot.zoneName);
    notify('Sélectionnez maintenant une case vide de destination.', 'info');
  }, [notify]);

  const handleLocateOnPlan = useCallback(
    (wine: Wine) => {
      const firstSlot = cellar.slots.find((s) => s.idVin === wine.idVin);
      if (!firstSlot) {
        notify(`« ${wine.nom} » n’est pas encore placé sur le plan.`, 'info');
        setActiveTab('cave');
        return;
      }
      setActiveZoneName(firstSlot.zoneName);
      setHighlightedWineId(wine.idVin);
      setActiveTab('cave');
      notify(`${wine.nom} localisé dans ${firstSlot.zoneName} · L${firstSlot.ligne} C${firstSlot.colonne}.`, 'info');
    },
    [cellar.slots, notify]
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

  const handleDeleteWine = (wine: Wine) => {
    setCellar(deleteWineReference(cellar, wine.idVin));
    setSelectedWineId(null);
    setSelectedSlot(null);
    notify(`Référence « ${wine.nom} » supprimée.`);
  };

  const handleUpdateWinePhoto = useCallback(
    (wine: Wine, photoUrl: string) => {
      setCellar((prev) => upsertWine(prev, { ...wine, photoUrl }));
      notify(`Photo mise à jour pour « ${wine.nom} ».`);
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

  const handleCancelBatchEnrich = useCallback(() => {
    cancelBatchRef.current = true;
  }, []);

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

      const CHUNK_SIZE = 6;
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
    <div className="min-h-screen bg-[#0b0a09] text-[#f4efe8] flex flex-col">
      {/* Top Bar Contract: [Brand] — [5 single-line nav links] — [1 primary action] */}
      <header className="sticky top-0 z-30 h-14 md:h-16 bg-[#0b0a09]/88 backdrop-blur-md border-b border-white/[0.06]">
        <div className="max-w-7xl mx-auto h-full px-4 md:px-8 flex items-center justify-between gap-8">
          {/* Zone 1: Single wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('cave')}
            className="font-serif text-[26px] font-medium tracking-tight text-[#f4efe8] whitespace-nowrap shrink-0 cursor-pointer"
          >
            Caveau
          </button>

          {/* Zone 2: Desktop 5-tab navigation */}
          <nav aria-label="Navigation principale" className="hidden md:flex items-center gap-8">
            {NAV_ITEMS.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`relative py-1 text-[13px] font-medium tracking-wide transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active ? 'text-[#f4efe8]' : 'text-[#8e8276] hover:text-[#e6dfd5]'
                  }`}
                >
                  {item.label}
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute left-0 right-0 -bottom-[2px] h-[1.5px] bg-[#c9a86c] rounded-full"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Single primary CTA */}
          <button
            type="button"
            onClick={handleOpenAddWineHeader}
            className="min-h-[36px] md:min-h-[38px] px-4 rounded-full bg-[#7c2434] hover:bg-[#932c3f] text-xs font-medium text-[#f4efe8] inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="hidden sm:inline">Ajouter un vin</span>
            <span className="sm:hidden">Vin</span>
          </button>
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
            incompleteCount={incompleteCount}
            batchRunning={batchRunning}
            batchProgress={batchProgress}
            onChangeViewMode={handleChangeViewMode}
            onSelectZone={(name) => setActiveZoneName(name)}
            onOpenNewZone={() => {
              setEditingZone(null);
              setZoneModalOpen(true);
            }}
            onOpenEditZone={(z) => {
              setEditingZone(z);
              setZoneModalOpen(true);
            }}
            onClickOccupiedSlot={handleClickOccupiedSlot}
            onClickEmptySlot={handleClickEmptySlot}
            onCancelMove={() => setMovingSlot(null)}
            onStartPlaceUnplaced={(id) => {
              setMovingSlot(null);
              setPlacingUnplacedId(id);
            }}
            onCancelPlaceUnplaced={() => setPlacingUnplacedId(null)}
            onClearHighlight={() => setHighlightedWineId(null)}
            onRunBatchEnrich={() => handleRunBatchEnrich(false)}
          />
        )}

        {activeTab === 'recherche' && (
          <SearchView
            wines={cellar.wines}
            slots={cellar.slots}
            zones={cellar.zones}
            onSelectWine={(wine, firstSlot) => {
              setSelectedWineId(wine.idVin);
              setSelectedSlot(firstSlot ?? null);
            }}
            onLocateOnPlan={handleLocateOnPlan}
            onConsumeOne={handleConsumeOne}
          />
        )}

        {activeTab === 'sommelier' && (
          <SommelierView
            cellar={cellar}
            winesById={winesById}
            onLocateWine={handleLocateOnPlan}
            onConsumeWine={(wine) => handleConsumeOne(wine)}
          />
        )}

        {activeTab === 'stats' && <StatsView cellar={cellar} />}

        {activeTab === 'outils' && (
          <ToolsView
            cellar={cellar}
            incompleteCount={incompleteCount}
            batchRunning={batchRunning}
            batchProgress={batchProgress}
            onImportResult={handleImportResult}
            onRestoreJson={handleRestoreJson}
            onResetDemo={handleResetDemo}
            onClearAll={handleClearAll}
            onRunBatchEnrich={handleRunBatchEnrich}
            onCancelBatchEnrich={handleCancelBatchEnrich}
            onRepairEncoding={handleRepairEncoding}
            onNotify={notify}
          />
        )}
      </main>

      {/* Mobile Fixed Bottom Navigation (5 tabs, <= 64px height so top+bottom <= 15% of 844px) */}
      <nav
        aria-label="Navigation mobile"
        className="md:hidden fixed bottom-0 left-0 right-0 z-30 bg-[#0b0a09]/95 backdrop-blur-md border-t border-white/[0.06] pb-safe"
      >
        <div className="grid grid-cols-5 h-16">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                  active ? 'text-[#e0c38e]' : 'text-[#8a7e72]'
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
        producer={selectedProducer}
        onClose={() => {
          setSelectedWineId(null);
          setSelectedSlot(null);
        }}
        onConsume={handleConsumeOne}
        onStartMove={handleStartMove}
        onEnrich={handleEnrichWine}
        onEdit={handleEditWine}
        onDelete={handleDeleteWine}
        onUpdatePhoto={handleUpdateWinePhoto}
      />

      {/* Add / Edit Wine Modal (with Gemini Enrichment & Unplaced Picker) */}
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
      />

      {/* Add / Edit Cellar Zone Modal */}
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

      {/* Toast Notifications */}
      <ToastHost toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
