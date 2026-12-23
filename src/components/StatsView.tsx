import { useMemo, useState } from 'react';
import { Search, RotateCcw, Pencil, Check, X, AlertTriangle, RefreshCw, ExternalLink } from 'lucide-react';
import type { CellarData, MaturityStatus, Wine, WineColor } from '../types/cellar';
import { computeCellarStats, computePriceComparisons } from '../utils/stats';
import { formatEuro, formatShortDate, formatSignedEuro, formatSignedPct, WINE_COLOR_TOKENS } from '../utils/wineTheme';
import { parseFrenchNumber } from '../utils/plocParser';
import { PieChart, type PieSlice } from './PieChart';
import { CavePieOverview } from './CavePieOverview';

interface StatsViewProps {
  cellar: CellarData;
  onOpenZoneRack?: (zoneName: string) => void;
  onFilterByZoneColor?: (zoneName: string, color?: WineColor) => void;
  onFilterByColor?: (color: WineColor) => void;
  onFilterByMaturity?: (status: MaturityStatus) => void;
  onSelectWine?: (wine: Wine) => void;
  onRestoreConsumed: (entryId: string) => void;
  onUpdateConsumed: (
    entryId: string,
    patch: { noteDegustation?: string; noteDegustationScore?: number | null }
  ) => void;
  priceBatchRunning?: boolean;
  priceBatchProgress?: { done: number; total: number } | null;
  onRunBatchPrices?: (onlyWithPurchasePrice: boolean) => void;
  onCancelBatchPrices?: () => void;
}

const PAGE_SIZE = 15;

export function StatsView({
  cellar,
  onOpenZoneRack,
  onFilterByZoneColor,
  onFilterByColor,
  onFilterByMaturity,
  onSelectWine,
  onRestoreConsumed,
  onUpdateConsumed,
  priceBatchRunning = false,
  priceBatchProgress = null,
  onRunBatchPrices,
  onCancelBatchPrices,
}: StatsViewProps) {
  const currentYear = new Date().getFullYear();
  const stats = useMemo(() => computeCellarStats(cellar, currentYear), [cellar, currentYear]);
  const priceComparisons = useMemo(() => computePriceComparisons(cellar), [cellar]);

  // Price comparison table state
  const [compSort, setCompSort] = useState<'gain' | 'loss' | 'name'>('gain');
  const [compVisibleCount, setCompVisibleCount] = useState(PAGE_SIZE);
  const [onlyWithPurchasePrice, setOnlyWithPurchasePrice] = useState(true);

  // Tasting journal state
  const [journalQuery, setJournalQuery] = useState('');
  const [journalSort, setJournalSort] = useState<'recent' | 'score'>('recent');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  const [editNote, setEditNote] = useState('');
  const [editScore, setEditScore] = useState('');

  const maxRegion = Math.max(1, ...stats.byRegion.map((r) => r.bottles));
  const maxVintage = Math.max(1, ...stats.byVintage.map((v) => v.bottles));
  const maxMaturity = Math.max(1, ...stats.byMaturity.map((m) => m.bottles));

  const colorSlices: PieSlice[] = useMemo(
    () =>
      stats.byColor.map((item) => ({
        id: item.color,
        label: item.color,
        value: item.bottles,
        color: WINE_COLOR_TOKENS[item.color].barFill,
      })),
    [stats.byColor]
  );

  const maturityColors: Record<string, string> = {
    to_drink: '#e8a24f',
    peak: '#c8a56a',
    wait: '#7f756b',
    past: '#c04459',
    unknown: '#4e4741',
  };

  const filteredConsumed = useMemo(() => {
    const q = journalQuery
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();

    const list = cellar.consumed.filter((entry) => {
      if (!q) return true;
      const hay = [
        entry.nomDuVin,
        entry.producteur,
        entry.appellation,
        entry.region,
        entry.millesime ? String(entry.millesime) : '',
        entry.noteDegustation ?? '',
      ]
        .join(' ')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
      return hay.includes(q);
    });

    if (journalSort === 'score') {
      return [...list].sort((a, b) => {
        const sa = typeof a.noteDegustationScore === 'number' ? a.noteDegustationScore : -1;
        const sb = typeof b.noteDegustationScore === 'number' ? b.noteDegustationScore : -1;
        if (sb !== sa) return sb - sa;
        return b.dateConsommation.localeCompare(a.dateConsommation);
      });
    }

    return list;
  }, [cellar.consumed, journalQuery, journalSort]);

  const visibleConsumed = filteredConsumed.slice(0, visibleCount);
  const remainingConsumed = Math.max(0, filteredConsumed.length - visibleConsumed.length);

  const startEdit = (entryId: string, note?: string, score?: number | null) => {
    setEditingEntryId(entryId);
    setEditNote(note ?? '');
    setEditScore(typeof score === 'number' ? String(score) : '');
  };

  const cancelEdit = () => {
    setEditingEntryId(null);
    setEditNote('');
    setEditScore('');
  };

  const saveEdit = (entryId: string) => {
    const trimmedScore = editScore.trim();
    const parsedScore = trimmedScore === '' ? null : parseFrenchNumber(trimmedScore);
    const validScore =
      parsedScore !== null && Number.isFinite(parsedScore)
        ? Math.max(0, Math.min(20, Math.round(parsedScore * 2) / 2))
        : null;
    onUpdateConsumed(entryId, {
      noteDegustation: editNote.trim(),
      noteDegustationScore: validScore,
    });
    cancelEdit();
  };

  const sortedComparisons = useMemo(() => {
    const list = [...priceComparisons];
    list.sort((a, b) => {
      if (compSort === 'name') {
        return a.wine.nom.localeCompare(b.wine.nom, 'fr');
      }
      const da = a.deltaTotal;
      const db = b.deltaTotal;
      if (da === null && db === null) return a.wine.nom.localeCompare(b.wine.nom, 'fr');
      if (da === null) return 1;
      if (db === null) return -1;
      if (compSort === 'loss') return da - db || a.wine.nom.localeCompare(b.wine.nom, 'fr');
      return db - da || a.wine.nom.localeCompare(b.wine.nom, 'fr');
    });
    return list;
  }, [priceComparisons, compSort]);

  const visibleComparisons = sortedComparisons.slice(0, compVisibleCount);
  const remainingComparisons = Math.max(0, sortedComparisons.length - visibleComparisons.length);

  const hasNonStandardFormats = stats.largeFormatCount > 0 || stats.halfFormatCount > 0;
  const comparableTone =
    stats.comparableDeltaValue > 0.005
      ? 'text-cellar-sage'
      : stats.comparableDeltaValue < -0.005
        ? 'text-[#a32037] dark:text-[#f094a3]'
        : 'text-cellar-secondary';

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="pb-5 border-b border-cellar-border">
        <h1 className="font-serif text-3xl md:text-[42px] font-medium text-cellar-text tracking-tight leading-none">
          Statistiques
        </h1>
        <p className="text-sm text-cellar-muted mt-2">
          Vue d’ensemble de votre stock actif, valorisation, casiers, équilibre de garde et journal de dégustation.
        </p>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-cellar-border bg-cellar-surface p-5 md:p-6 space-y-2 shadow-xs">
          <div className="text-xs text-cellar-muted">Bouteilles en stock</div>
          <div className="font-serif text-3xl md:text-4xl font-medium text-cellar-text lining-nums tabular-nums leading-none">
            {stats.totalBottles}
          </div>
          <div className="text-xs text-cellar-gold pt-1 space-y-0.5">
            <div>
              {stats.unplacedCount > 0 ? `${stats.unplacedCount} à placer` : 'Toutes placées'}
            </div>
            {hasNonStandardFormats && (
              <div className="text-cellar-muted font-mono tabular-nums">
                éq. {stats.equivalent75clBottles} bt 75 cl
                {stats.largeFormatCount > 0 ? ` · ${stats.largeFormatCount} grand format` : ''}
              </div>
            )}
          </div>
        </div>

        <div className="rounded-2xl border border-cellar-border bg-cellar-surface p-5 md:p-6 space-y-2 shadow-xs">
          <div className="text-xs text-cellar-muted">Références actives</div>
          <div className="font-serif text-3xl md:text-4xl font-medium text-cellar-text lining-nums tabular-nums leading-none">
            {stats.activeReferences}
          </div>
          <div className="text-xs text-cellar-gold pt-1">
            {cellar.zones.length} {cellar.zones.length > 1 ? 'casiers' : 'casier'}
          </div>
        </div>

        <div className="rounded-2xl border border-cellar-border bg-cellar-surface p-5 md:p-6 space-y-2 shadow-xs">
          <div className="text-xs text-cellar-muted">Valeur estimée</div>
          <div className="font-serif text-3xl md:text-4xl font-medium text-cellar-text lining-nums tabular-nums leading-none">
            {formatEuro(stats.totalEstimatedValue)}
          </div>
          <div className="text-xs pt-1 space-y-0.5">
            <div className="text-cellar-gold tabular-nums">
              {stats.estimatedCoveragePct}% des réf. estimées
            </div>
            {stats.comparableRefCount > 0 ? (
              <div className="text-cellar-muted font-mono tabular-nums">
                <span className={comparableTone}>
                  {formatSignedEuro(stats.comparableDeltaValue)}
                  {stats.comparableDeltaPct !== null ? ` (${formatSignedPct(stats.comparableDeltaPct)})` : ''}
                </span>{' '}
                sur {stats.comparableRefCount} réf.
              </div>
            ) : stats.purchaseRefCount > 0 ? (
              <div className="text-cellar-muted font-mono tabular-nums">
                Achat : {formatEuro(stats.totalPurchaseValue)} ({stats.purchaseCoveragePct}%)
              </div>
            ) : null}
          </div>
        </div>

        <div className="rounded-2xl border border-cellar-border bg-cellar-surface p-5 md:p-6 space-y-2 shadow-xs">
          <div className="text-xs text-cellar-muted">À boire en {currentYear}</div>
          <div className="font-serif text-3xl md:text-4xl font-medium text-cellar-text lining-nums tabular-nums leading-none">
            {stats.drinkThisYearCount}
          </div>
          <div className="text-xs pt-1 space-y-0.5">
            <div className="text-cellar-gold">{stats.atPeakCount} à apogée</div>
            {stats.pastCount > 0 &&
              (onFilterByMaturity ? (
                <button
                  type="button"
                  onClick={() => onFilterByMaturity('past')}
                  className="inline-flex items-center gap-1 text-[#a32037] dark:text-[#f094a3] hover:opacity-80 underline underline-offset-2 cursor-pointer"
                >
                  <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
                  <span>
                    {stats.pastCount} passée{stats.pastCount > 1 ? 's' : ''} d’apogée
                  </span>
                </button>
              ) : (
                <div className="inline-flex items-center gap-1 text-[#a32037] dark:text-[#f094a3]">
                  <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
                  <span>
                    {stats.pastCount} passée{stats.pastCount > 1 ? 's' : ''} d’apogée
                  </span>
                </div>
              ))}
          </div>
        </div>
      </div>

      {/* Valorisation vs Prix d'achat (apples-to-apples comparison) */}
      {priceComparisons.length > 0 && (
        <section className="rounded-2xl border border-cellar-border bg-cellar-surface p-6 space-y-5 shadow-xs">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
            <div>
              <h2 className="font-serif text-2xl font-medium text-cellar-text">
                Valorisation vs prix d’achat
              </h2>
              <p className="text-xs text-cellar-muted mt-1 tabular-nums">
                Comparaison à périmètre constant sur les {stats.comparableRefCount} référence{stats.comparableRefCount > 1 ? 's' : ''} ({stats.comparableBottleCount} bouteille{stats.comparableBottleCount > 1 ? 's' : ''}) disposant à la fois d’un prix d’achat et d’une estimation actuelle.
              </p>
            </div>

            <div
              role="group"
              aria-label="Trier la comparaison des prix"
              className="flex items-center gap-1 p-1 rounded-full bg-cellar-elevated border border-cellar-border self-start sm:self-auto"
            >
              {(
                [
                  { id: 'gain', label: 'Hausses' },
                  { id: 'loss', label: 'Baisses' },
                  { id: 'name', label: 'Nom' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setCompSort(opt.id)}
                  aria-pressed={compSort === opt.id}
                  className={`min-h-[32px] px-3 rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    compSort === opt.id
                      ? 'bg-cellar-surface text-cellar-gold shadow-xs'
                      : 'text-cellar-muted hover:text-cellar-text'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {onRunBatchPrices && (
            <div className="rounded-xl border border-[#b5893a]/30 dark:border-[#dfb976]/25 bg-amber-50/75 dark:bg-[#17130f] p-4 space-y-3">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="text-xs text-cellar-secondary">
                    Actualisation des cours chez les cavistes français (Millésima, Comptoir des Millésimes, Château.net, cavistes spécialisés).
                  </div>
                  <div className="flex items-center gap-1.5 text-[11px] text-cellar-muted">
                    <span>Périmètre :</span>
                    <button
                      type="button"
                      disabled={priceBatchRunning}
                      onClick={() => setOnlyWithPurchasePrice(true)}
                      aria-pressed={onlyWithPurchasePrice}
                      className={`px-2 py-0.5 rounded-full transition-colors cursor-pointer disabled:cursor-not-allowed ${
                        onlyWithPurchasePrice
                          ? 'bg-cellar-surface text-cellar-gold border border-cellar-border'
                          : 'text-cellar-muted hover:text-cellar-text'
                      }`}
                    >
                      Réf. avec prix d’achat
                    </button>
                    <button
                      type="button"
                      disabled={priceBatchRunning}
                      onClick={() => setOnlyWithPurchasePrice(false)}
                      aria-pressed={!onlyWithPurchasePrice}
                      className={`px-2 py-0.5 rounded-full transition-colors cursor-pointer disabled:cursor-not-allowed ${
                        !onlyWithPurchasePrice
                          ? 'bg-cellar-surface text-cellar-gold border border-cellar-border'
                          : 'text-cellar-muted hover:text-cellar-text'
                      }`}
                    >
                      Toutes
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {priceBatchRunning && onCancelBatchPrices ? (
                    <button
                      type="button"
                      onClick={onCancelBatchPrices}
                      className="min-h-[38px] px-4 rounded-full border border-cellar-border bg-cellar-surface hover:bg-cellar-hover text-xs font-medium text-cellar-text inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <X className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Arrêter</span>
                    </button>
                  ) : null}
                  <button
                    type="button"
                    disabled={priceBatchRunning}
                    onClick={() => onRunBatchPrices(onlyWithPurchasePrice)}
                    className="min-h-[38px] px-4 rounded-full bg-[#c9a86c] hover:bg-[#d8b87d] disabled:opacity-65 disabled:cursor-wait text-xs font-semibold text-[#17130d] inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shadow-xs"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${priceBatchRunning ? 'animate-spin' : ''}`}
                      aria-hidden="true"
                    />
                    <span>
                      {priceBatchRunning
                        ? 'Recherche en cours…'
                        : 'Actualiser les estimations (web)'}
                    </span>
                  </button>
                </div>
              </div>

              {priceBatchRunning && priceBatchProgress && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-cellar-secondary">
                    <span>Analyse des offres cavistes…</span>
                    <span>
                      {priceBatchProgress.done} / {priceBatchProgress.total}
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-cellar-elevated overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#b5893a] dark:bg-[#dfb976] transition-all duration-300"
                      style={{
                        width: `${
                          priceBatchProgress.total > 0
                            ? Math.min(100, Math.round((priceBatchProgress.done / priceBatchProgress.total) * 100))
                            : 0
                        }%`,
                      }}
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Comparable totals bar */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="rounded-xl border border-cellar-border-soft bg-cellar-elevated/65 p-4 space-y-1">
              <div className="text-[11px] text-cellar-muted">Prix d’achat (réf. comparées)</div>
              <div className="font-serif text-2xl font-medium text-cellar-text lining-nums tabular-nums">
                {formatEuro(stats.comparablePurchaseValue)}
              </div>
              {stats.purchaseRefCount > stats.comparableRefCount && (
                <div className="text-[11px] text-cellar-muted tabular-nums">
                  Total connu : {formatEuro(stats.totalPurchaseValue)} ({stats.purchaseRefCount} réf.)
                </div>
              )}
            </div>

            <div className="rounded-xl border border-cellar-border-soft bg-cellar-elevated/65 p-4 space-y-1">
              <div className="text-[11px] text-cellar-muted">Estimation actuelle (réf. comparées)</div>
              <div className="font-serif text-2xl font-medium text-cellar-text lining-nums tabular-nums">
                {formatEuro(stats.comparableEstimatedValue)}
              </div>
              <div className="text-[11px] text-cellar-muted tabular-nums">
                {stats.comparableBottleCount} bouteille{stats.comparableBottleCount > 1 ? 's' : ''} comparée{stats.comparableBottleCount > 1 ? 's' : ''}
              </div>
            </div>

            <div className="rounded-xl border border-cellar-border-soft bg-cellar-elevated/65 p-4 space-y-1">
              <div className="text-[11px] text-cellar-muted">Écart global de la cave</div>
              <div className={`font-serif text-2xl font-medium lining-nums tabular-nums ${comparableTone}`}>
                {stats.comparableRefCount > 0 ? formatSignedEuro(stats.comparableDeltaValue) : '—'}
              </div>
              <div className={`text-[11px] font-mono tabular-nums ${comparableTone}`}>
                {stats.comparableDeltaPct !== null
                  ? formatSignedPct(stats.comparableDeltaPct)
                  : 'Estimations manquantes'}
              </div>
            </div>
          </div>

          {/* Per-wine comparison table */}
          <div className="overflow-x-auto -mx-2 px-2">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-cellar-border text-cellar-muted">
                  <th className="py-2.5 pr-3 font-medium">Vin</th>
                  <th className="py-2.5 px-2 font-medium text-right whitespace-nowrap">Stock</th>
                  <th className="py-2.5 px-2 font-medium text-right whitespace-nowrap">Achat</th>
                  <th className="py-2.5 px-2 font-medium text-right whitespace-nowrap">Estimation</th>
                  <th className="py-2.5 px-2 font-medium text-right whitespace-nowrap">Écart / bt</th>
                  <th className="py-2.5 pl-2 font-medium text-right whitespace-nowrap">Écart stock</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-cellar-border-soft">
                {visibleComparisons.map((entry) => {
                  const tone =
                    entry.deltaUnit === null
                      ? 'text-cellar-muted'
                      : entry.deltaUnit > 0.005
                        ? 'text-cellar-sage'
                        : entry.deltaUnit < -0.005
                          ? 'text-[#a32037] dark:text-[#f094a3]'
                          : 'text-cellar-secondary';
                  return (
                    <tr key={entry.wine.idVin} className="hover:bg-cellar-elevated/45 transition-colors">
                      <td className="py-2.5 pr-3">
                        {onSelectWine ? (
                          <button
                            type="button"
                            onClick={() => onSelectWine(entry.wine)}
                            className="text-left group cursor-pointer"
                          >
                            <div className="text-cellar-text group-hover:text-cellar-gold transition-colors font-medium">
                              {entry.wine.nom}
                              {entry.wine.millesime && (
                                <span className="font-mono text-cellar-gold ml-1.5 tabular-nums">
                                  {entry.wine.millesime}
                                </span>
                              )}
                            </div>
                          </button>
                        ) : (
                          <div className="text-cellar-text font-medium">
                            {entry.wine.nom}
                            {entry.wine.millesime && (
                              <span className="font-mono text-cellar-gold ml-1.5 tabular-nums">
                                {entry.wine.millesime}
                              </span>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums text-cellar-secondary whitespace-nowrap">
                        {entry.wine.stock}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums text-cellar-secondary whitespace-nowrap">
                        {formatEuro(entry.prixAchat)}
                      </td>
                      <td className="py-2.5 px-2 text-right font-mono tabular-nums text-cellar-text whitespace-nowrap">
                        <div>{entry.estimation !== null ? formatEuro(entry.estimation) : '—'}</div>
                        {entry.wine.estimationSourceUrl && (
                          <a
                            href={entry.wine.estimationSourceUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-sans text-[10px] text-cellar-gold hover:text-cellar-text inline-flex items-center justify-end gap-0.5 max-w-[140px]"
                            title={entry.wine.estimationSourceLabel || 'Voir la source'}
                          >
                            <span className="truncate">
                              {entry.wine.estimationSourceLabel
                                ?.replace(/^\d+ cavistes \(médiane · /, '')
                                .replace(/^\d+ offres · (mill\. \d{4}) \(([^)]+)\)$/, '$2 · $1')
                                .replace(/\)$/, '') || 'Source'}
                            </span>
                            <ExternalLink className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
                          </a>
                        )}
                      </td>
                      <td className={`py-2.5 px-2 text-right font-mono tabular-nums whitespace-nowrap ${tone}`}>
                        {entry.deltaUnit !== null ? (
                          <span>
                            {formatSignedEuro(entry.deltaUnit)}
                            {entry.deltaPct !== null && (
                              <span className="text-[10px] opacity-85 ml-1">
                                ({formatSignedPct(entry.deltaPct)})
                              </span>
                            )}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className={`py-2.5 pl-2 text-right font-mono tabular-nums font-medium whitespace-nowrap ${tone}`}>
                        {entry.deltaTotal !== null ? formatSignedEuro(entry.deltaTotal) : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {remainingComparisons > 0 && (
            <div className="pt-1 text-center">
              <button
                type="button"
                onClick={() => setCompVisibleCount((prev) => prev + PAGE_SIZE)}
                className="min-h-[38px] px-5 rounded-full border border-cellar-border bg-cellar-elevated/60 hover:border-cellar-gold/55 text-xs font-medium text-cellar-gold transition-colors cursor-pointer"
              >
                Voir plus ({remainingComparisons} restante{remainingComparisons > 1 ? 's' : ''})
              </button>
            </div>
          )}
        </section>
      )}

      {/* Casiers en camembert */}
      <CavePieOverview
        cellar={cellar}
        onOpenZoneRack={onOpenZoneRack}
        onFilterByZoneColor={onFilterByZoneColor}
        compact
      />

      {/* Charts 2x2 grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* 1. By color */}
        <section className="rounded-2xl border border-cellar-border bg-cellar-surface p-6 space-y-5 shadow-xs">
          <h2 className="font-serif text-2xl font-medium text-cellar-text">
            Répartition par couleur
          </h2>
          <PieChart
            slices={colorSlices}
            size={156}
            innerRadiusRatio={0}
            ariaLabel="Camembert répartition par couleur"
            emptyLabel="Aucune bouteille en stock."
            onSliceClick={
              onFilterByColor
                ? (slice) => onFilterByColor(slice.id as WineColor)
                : undefined
            }
          />
        </section>

        {/* 2. By maturity / apogée window */}
        <section className="rounded-2xl border border-cellar-border bg-cellar-surface p-6 space-y-5 shadow-xs">
          <h2 className="font-serif text-2xl font-medium text-cellar-text">
            Fenêtre d’apogée
          </h2>
          <div className="space-y-3.5">
            {stats.byMaturity.map((m) => {
              const rowContent = (
                <>
                  <div className="flex items-center justify-between text-xs">
                    <span className={m.status === 'past' && m.bottles > 0 ? 'text-[#a32037] dark:text-[#f094a3] font-medium' : 'text-cellar-text'}>
                      {m.label}
                    </span>
                    <span className="font-mono tabular-nums text-cellar-secondary">{m.bottles} bt</span>
                  </div>
                  <div className="h-2.5 rounded-full bg-cellar-elevated overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all"
                      style={{
                        width: `${Math.max(m.bottles > 0 ? 4 : 0, (m.bottles / maxMaturity) * 100)}%`,
                        backgroundColor: maturityColors[m.status] ?? '#7f756b',
                      }}
                    />
                  </div>
                </>
              );

              if (onFilterByMaturity && m.bottles > 0) {
                return (
                  <button
                    key={m.status}
                    type="button"
                    onClick={() => onFilterByMaturity(m.status)}
                    className="w-full text-left space-y-1.5 hover:opacity-90 transition-opacity cursor-pointer"
                  >
                    {rowContent}
                  </button>
                );
              }
              return (
                <div key={m.status} className="space-y-1.5">
                  {rowContent}
                </div>
              );
            })}
          </div>
        </section>

        {/* 3. By region */}
        <section className="rounded-2xl border border-cellar-border bg-cellar-surface p-6 space-y-5 shadow-xs">
          <h2 className="font-serif text-2xl font-medium text-cellar-text">
            Par région
          </h2>
          {stats.byRegion.length === 0 ? (
            <p className="text-sm text-cellar-muted">Aucune donnée région.</p>
          ) : (
            <div className="space-y-3">
              {stats.byRegion.map((r) => (
                <div key={r.label} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-cellar-text">{r.label}</span>
                    <span className="font-mono tabular-nums text-cellar-secondary">{r.bottles} bt</span>
                  </div>
                  <div className="h-2 rounded-full bg-cellar-elevated overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#8b2635] dark:bg-[#9e2a3b]"
                      style={{ width: `${(r.bottles / maxRegion) * 100}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* 4. By vintage */}
        <section className="rounded-2xl border border-cellar-border bg-cellar-surface p-6 space-y-5 shadow-xs">
          <h2 className="font-serif text-2xl font-medium text-cellar-text">
            Par millésime
          </h2>
          {stats.byVintage.length === 0 ? (
            <p className="text-sm text-cellar-muted">Aucun millésime enregistré.</p>
          ) : (
            <div className="flex items-end gap-2 h-44 pt-4 overflow-x-auto pb-1">
              {stats.byVintage.map((v) => {
                const heightPct = Math.max(8, (v.bottles / maxVintage) * 100);
                return (
                  <div
                    key={v.label}
                    className="flex-1 min-w-[34px] h-full flex flex-col items-center justify-end gap-1.5"
                  >
                    <span className="font-mono tabular-nums text-[10px] text-cellar-secondary">
                      {v.bottles}
                    </span>
                    <div className="w-full max-w-[32px] flex-1 flex items-end">
                      <div
                        className="w-full rounded-t bg-[#b5893a]/85 dark:bg-[#dfb976]/85 hover:bg-[#8c6621] dark:hover:bg-[#ebd09b] transition-colors"
                        style={{ height: `${heightPct}%` }}
                        title={`${v.label} : ${v.bottles} bouteille(s)`}
                      />
                    </div>
                    <span className="font-mono tabular-nums text-[10px] text-cellar-muted">
                      {v.label}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Tasting Journal */}
      <section className="rounded-2xl border border-cellar-border bg-cellar-surface p-6 space-y-5 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-serif text-2xl font-medium text-cellar-text">
              Journal de dégustation
            </h2>
            <p className="text-xs text-cellar-muted mt-0.5 tabular-nums">
              {cellar.consumed.length} {cellar.consumed.length > 1 ? 'bouteilles dégustées' : 'bouteille dégustée'}
            </p>
          </div>

          {cellar.consumed.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search
                  className="w-3.5 h-3.5 text-cellar-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={journalQuery}
                  onChange={(e) => {
                    setJournalQuery(e.target.value);
                    setVisibleCount(PAGE_SIZE);
                  }}
                  placeholder="Rechercher un vin ou une note…"
                  aria-label="Rechercher dans le journal de dégustation"
                  className="min-h-[38px] pl-8 pr-3 rounded-full bg-cellar-input border border-cellar-border focus:border-cellar-gold/70 focus:outline-none text-xs text-cellar-text placeholder:text-cellar-muted w-56 sm:w-60"
                />
              </div>
              <div
                role="group"
                aria-label="Trier le journal"
                className="flex items-center gap-1 p-1 rounded-full bg-cellar-elevated border border-cellar-border"
              >
                <button
                  type="button"
                  onClick={() => setJournalSort('recent')}
                  aria-pressed={journalSort === 'recent'}
                  className={`min-h-[32px] px-3 rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    journalSort === 'recent'
                      ? 'bg-cellar-surface text-cellar-gold shadow-xs'
                      : 'text-cellar-muted hover:text-cellar-text'
                  }`}
                >
                  Plus récentes
                </button>
                <button
                  type="button"
                  onClick={() => setJournalSort('score')}
                  aria-pressed={journalSort === 'score'}
                  className={`min-h-[32px] px-3 rounded-full text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    journalSort === 'score'
                      ? 'bg-cellar-surface text-cellar-gold shadow-xs'
                      : 'text-cellar-muted hover:text-cellar-text'
                  }`}
                >
                  Meilleures notes
                </button>
              </div>
            </div>
          )}
        </div>

        {cellar.consumed.length === 0 ? (
          <p className="text-sm text-cellar-muted">
            Lorsque vous sortez une bouteille (-1), elle apparaît ici avec sa date, sa note de dégustation et la possibilité de la remettre en cave.
          </p>
        ) : filteredConsumed.length === 0 ? (
          <p className="text-sm text-cellar-muted">
            Aucune dégustation ne correspond à « {journalQuery} ».
          </p>
        ) : (
          <div className="space-y-4">
            <div className="divide-y divide-cellar-border-soft text-sm">
              {visibleConsumed.map((entry) => {
                const isEditing = editingEntryId === entry.id;
                return (
                  <div key={entry.id} className="py-4 space-y-2.5">
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-cellar-text font-medium">{entry.nomDuVin}</span>
                          {entry.millesime && (
                            <span className="font-mono tabular-nums text-xs text-cellar-gold">
                              {entry.millesime}
                            </span>
                          )}
                          {typeof entry.noteDegustationScore === 'number' && !isEditing && (
                            <span className="font-mono tabular-nums text-xs font-semibold text-cellar-gold px-2 py-0.5 rounded-full bg-cellar-elevated border border-cellar-gold/35">
                              {entry.noteDegustationScore}/20
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-cellar-muted">
                          {[entry.couleur, entry.appellation || entry.region, entry.emplacement]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                        {!isEditing && entry.noteDegustation && (
                          <p className="text-xs text-cellar-secondary italic leading-relaxed pt-0.5">
                            « {entry.noteDegustation} »
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0 flex-wrap">
                        <span className="text-xs font-mono tabular-nums text-cellar-muted mr-1">
                          {formatShortDate(entry.dateConsommation)}
                        </span>
                        {!isEditing && (
                          <>
                            <button
                              type="button"
                              onClick={() =>
                                startEdit(entry.id, entry.noteDegustation, entry.noteDegustationScore)
                              }
                              aria-label={`Modifier la note de ${entry.nomDuVin}`}
                              className="min-h-[38px] px-3 rounded-full border border-cellar-border bg-cellar-elevated/60 hover:border-cellar-gold/55 text-xs text-cellar-secondary hover:text-cellar-text inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>{entry.noteDegustation || typeof entry.noteDegustationScore === 'number' ? 'Modifier' : 'Noter'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => onRestoreConsumed(entry.id)}
                              className="min-h-[38px] px-3 rounded-full border border-cellar-gold/35 bg-cellar-elevated hover:bg-cellar-hover text-xs font-medium text-cellar-gold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                            >
                              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>Remettre en cave</span>
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {isEditing && (
                      <div className="rounded-xl border border-cellar-gold/35 bg-cellar-elevated/65 p-3.5 space-y-3">
                        <div className="grid grid-cols-1 sm:grid-cols-[120px_minmax(0,1fr)] gap-3">
                          <div>
                            <label
                              htmlFor={`edit-score-${entry.id}`}
                              className="block text-[11px] text-cellar-muted mb-1"
                            >
                              Note (/20)
                            </label>
                            <input
                              id={`edit-score-${entry.id}`}
                              type="number"
                              min={0}
                              max={20}
                              step={0.5}
                              value={editScore}
                              onChange={(e) => setEditScore(e.target.value)}
                              placeholder="Ex : 17"
                              className="w-full min-h-[40px] rounded-lg bg-cellar-input border border-cellar-border focus:border-cellar-gold/70 focus:outline-none px-3 text-sm font-mono tabular-nums text-cellar-text placeholder:text-cellar-muted"
                            />
                          </div>
                          <div>
                            <label
                              htmlFor={`edit-note-${entry.id}`}
                              className="block text-[11px] text-cellar-muted mb-1"
                            >
                              Note de dégustation / occasion
                            </label>
                            <input
                              id={`edit-note-${entry.id}`}
                              type="text"
                              value={editNote}
                              onChange={(e) => setEditNote(e.target.value)}
                              placeholder="Arômes, accords, convives…"
                              className="w-full min-h-[40px] rounded-lg bg-cellar-input border border-cellar-border focus:border-cellar-gold/70 focus:outline-none px-3 text-sm text-cellar-text placeholder:text-cellar-muted"
                            />
                          </div>
                        </div>
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={cancelEdit}
                            className="min-h-[38px] px-3.5 rounded-full text-xs text-cellar-secondary hover:text-cellar-text inline-flex items-center gap-1 cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Annuler</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => saveEdit(entry.id)}
                            className="min-h-[38px] px-4 rounded-full bg-[#c9a86c] hover:bg-[#d8b87d] text-xs font-semibold text-[#17130d] inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <Check className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Enregistrer</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {remainingConsumed > 0 && (
              <div className="pt-2 text-center">
                <button
                  type="button"
                  onClick={() => setVisibleCount((prev) => prev + PAGE_SIZE)}
                  className="min-h-[40px] px-5 rounded-full border border-cellar-border bg-cellar-elevated/60 hover:border-cellar-gold/55 text-xs font-medium text-cellar-gold transition-colors cursor-pointer"
                >
                  Voir plus ({remainingConsumed} restante{remainingConsumed > 1 ? 's' : ''})
                </button>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
