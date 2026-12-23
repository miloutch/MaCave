import { useState, useMemo, useEffect } from 'react';
import {
  Search,
  ChevronRight,
  ChevronLeft,
  MapPin,
  Minus,
  X,
  Wine as WineIcon,
  Globe,
  Map as MapIcon,
  Award,
  Calendar,
  Grape,
  User,
  LayoutGrid,
  Clock,
  Layers,
  LayoutList,
  Table2,
  ArrowUpDown,
  LayoutPanelTop,
  SlidersHorizontal,
} from 'lucide-react';
import type {
  CellarSlot,
  CellarZone,
  MaturityStatus,
  UnplacedBottle,
  Wine,
  WineColor,
  WineFilterPreset,
} from '../types/cellar';
import { getMaturityStatus, MATURITY_LABELS } from '../utils/plocParser';
import { WINE_COLORS, WINE_COLOR_TOKENS, formatEuro, formatSignedEuro } from '../utils/wineTheme';
import { getWinePhotoUrl, getBottleFormatBadge } from '../utils/winePhoto';
import { hasRealBottlePhoto } from '../utils/photoClient';
import { WineBottleThumb } from './WineBottleThumb';
import { PieChart, type PieSlice } from './PieChart';

type FilterSectionId =
  | 'all'
  | 'color'
  | 'maturity'
  | 'region'
  | 'appellation'
  | 'grape'
  | 'vintage'
  | 'producer'
  | 'zone'
  | 'country';

type WineListLayout = 'cards' | 'list' | 'table';
type WineSortKey =
  | 'name_asc'
  | 'vintage_desc'
  | 'vintage_asc'
  | 'stock_desc'
  | 'note_desc'
  | 'price_desc'
  | 'maturity';

interface SearchViewProps {
  wines: Wine[];
  slots: CellarSlot[];
  zones: CellarZone[];
  unplaced?: UnplacedBottle[];
  filterPreset?: WineFilterPreset | null;
  onClearFilterPreset?: () => void;
  onSelectWine: (wine: Wine, firstSlot?: CellarSlot) => void;
  onLocateOnPlan: (wine: Wine) => void;
  onConsumeOne: (wine: Wine, slot?: CellarSlot) => void;
  onRegisterBackHandler?: (handler: (() => boolean) | null) => void;
}

interface FilterOptionRow {
  value: string;
  label: string;
  references: number;
  bottles: number;
  estimatedValue: number;
  swatchColor?: string;
}

function norm(str: string): string {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

const MATURITY_ORDER: Record<MaturityStatus, number> = {
  past: 0,
  to_drink: 1,
  peak: 2,
  wait: 3,
  unknown: 4,
};

const MATURITY_COLORS: Record<MaturityStatus, string> = {
  to_drink: '#e8a24f',
  peak: '#c9a86c',
  wait: '#6e655c',
  past: '#8a3242',
  unknown: '#423c37',
};

const SECTION_CHART_PALETTE = [
  '#9e2e45',
  '#c8a856',
  '#c97d8b',
  '#7d6c56',
  '#d48c3b',
  '#6e8275',
  '#8c5a7a',
  '#5d7285',
  '#967652',
  '#627082',
];

const SECTION_META: Record<
  Exclude<FilterSectionId, 'all'>,
  {
    title: string;
    singular: string;
    description: string;
    icon: typeof WineIcon;
    accentBg: string;
    accentText: string;
  }
> = {
  color: {
    title: 'Couleurs',
    singular: 'Couleur',
    description: 'Rouge, Blanc, Rosé, Effervescent, Liquoreux',
    icon: WineIcon,
    accentBg: 'bg-[#36161d]',
    accentText: 'text-[#e39aa8]',
  },
  region: {
    title: 'Régions',
    singular: 'Région',
    description: 'Bordeaux, Bourgogne, Rhône, Champagne…',
    icon: MapIcon,
    accentBg: 'bg-[#2a2117]',
    accentText: 'text-[#d9bd86]',
  },
  appellation: {
    title: 'Appellations',
    singular: 'Appellation',
    description: 'AOC, AOP, Premiers et Grands Crus',
    icon: Award,
    accentBg: 'bg-[#2b2016]',
    accentText: 'text-[#e3c994]',
  },
  grape: {
    title: 'Cépages',
    singular: 'Cépage',
    description: 'Pinot Noir, Cabernet, Chardonnay, Syrah…',
    icon: Grape,
    accentBg: 'bg-[#271b24]',
    accentText: 'text-[#d8a7c0]',
  },
  vintage: {
    title: 'Millésimes',
    singular: 'Millésime',
    description: 'Classer et explorer par année',
    icon: Calendar,
    accentBg: 'bg-[#1c1f24]',
    accentText: 'text-[#c2c9d4]',
  },
  maturity: {
    title: 'Apogée & garde',
    singular: 'Statut de garde',
    description: 'À boire, à point, à garder',
    icon: Clock,
    accentBg: 'bg-[#2b2214]',
    accentText: 'text-[#f0b467]',
  },
  zone: {
    title: 'Casiers',
    singular: 'Casier',
    description: 'Vos zones de rangement et bouteilles à placer',
    icon: LayoutGrid,
    accentBg: 'bg-[#241c14]',
    accentText: 'text-[#c9a86c]',
  },
  producer: {
    title: 'Domaines & producteurs',
    singular: 'Producteur',
    description: 'Châteaux, domaines et maisons',
    icon: User,
    accentBg: 'bg-[#1f1b18]',
    accentText: 'text-[#d4cabd]',
  },
  country: {
    title: 'Pays',
    singular: 'Pays',
    description: 'Origine géographique de vos flacons',
    icon: Globe,
    accentBg: 'bg-[#1b221e]',
    accentText: 'text-[#a8c4b2]',
  },
};

const HUB_ORDER: Array<Exclude<FilterSectionId, 'all'>> = [
  'color',
  'maturity',
  'region',
  'appellation',
  'grape',
  'vintage',
  'zone',
  'producer',
  'country',
];

function extractWineGrapes(cepages: string): string[] {
  if (!cepages.trim()) return [];
  const list: string[] = [];
  for (const part of cepages.split(/[,;/]+/)) {
    const cleaned = part.replace(/\s*\d+\s*%/g, '').trim();
    if (cleaned.length >= 2) list.push(cleaned);
  }
  return list;
}

function BottleGlyph({ className = 'w-3 h-4' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 14 28"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <path d="M5.2 1.2C5.2 0.7 5.6 0.4 6.1 0.4H7.9C8.4 0.4 8.8 0.7 8.8 1.2V7.8C8.8 8.7 9.4 9.6 10.2 10.4C11.4 11.6 12.1 13.1 12.1 14.9V25.2C12.1 26.5 11.1 27.5 9.8 27.5H4.2C2.9 27.5 1.9 26.5 1.9 25.2V14.9C1.9 13.1 2.6 11.6 3.8 10.4C4.6 9.6 5.2 8.7 5.2 7.8V1.2Z" />
    </svg>
  );
}

function PlocWineCard({
  wine,
  wSlots,
  slotLabel,
  onOpen,
  onLocate,
  onConsume,
}: {
  wine: Wine;
  wSlots: CellarSlot[];
  slotLabel: string;
  onOpen: () => void;
  onLocate: () => void;
  onConsume: () => void;
}) {
  const tok = WINE_COLOR_TOKENS[wine.couleur];
  const mat = getMaturityStatus(wine.apogee);
  const formatBadge = getBottleFormatBadge(wine.formatBouteille);
  const src = getWinePhotoUrl(wine);
  const isReal = hasRealBottlePhoto(wine);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [src]);

  const secondaryLine = wine.region.trim() || wine.pays.trim() || '';
  const tertiaryLine = wine.appellation.trim() || wine.cuvee.trim() || '';

  return (
    <article
      className="group relative flex flex-col rounded-[20px] bg-[#15120f] border border-white/[0.08] hover:border-[#c9a86c]/50 overflow-hidden shadow-[0_10px_28px_rgba(0,0,0,0.4)] hover:shadow-[0_14px_34px_rgba(0,0,0,0.55)] transition-all duration-200 hover:-translate-y-0.5"
    >
      {/* Signature PLOC color-coded top border strip */}
      <div
        aria-hidden="true"
        className="h-[5px] w-full shrink-0"
        style={{ backgroundColor: tok.barFill }}
      />

      <button
        type="button"
        onClick={onOpen}
        className="flex flex-col flex-1 text-left cursor-pointer"
      >
        {/* Header: iconic circular stock badge + title + vintage + region/appellation */}
        <div className="p-3.5 sm:p-4 pb-2.5 flex items-start gap-2.5">
          <div
            title={`${wine.stock} ${wine.stock > 1 ? 'bouteilles' : 'bouteille'} en stock`}
            className="w-10 h-10 rounded-full bg-[#090807] border border-white/[0.14] shadow-md shrink-0 flex items-center justify-center gap-0.5 tabular-nums mt-0.5"
          >
            <BottleGlyph className="w-2.5 h-4 text-[#d9bd86] -rotate-12 shrink-0" />
            <span className="text-[13px] font-semibold text-[#f4efe8] leading-none">
              {wine.stock}
            </span>
          </div>

          <div className="min-w-0 flex-1 space-y-1">
            <h2 className="font-serif text-[16px] sm:text-[17px] font-medium leading-[1.2] text-[#f4efe8] group-hover:text-[#e3c994] transition-colors line-clamp-3 break-words">
              {wine.nom}
            </h2>
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="font-mono text-[14px] font-semibold tracking-tight text-[#e3c994] tabular-nums">
                {wine.millesime ?? 'NM'}
              </span>
              {formatBadge && (
                <span
                  title={formatBadge.label}
                  className="px-1.5 py-0.5 rounded bg-[#241c13] border border-[#c9a86c]/40 font-mono text-[10px] font-semibold text-[#e3c994] leading-none"
                >
                  {formatBadge.short}
                </span>
              )}
              {mat === 'past' && (
                <span
                  aria-label="Passé son apogée"
                  title="Passé son apogée"
                  className="px-1.5 py-0.5 rounded bg-[#36161d] border border-[#c04459]/60 text-[10px] font-semibold text-[#f094a3] leading-none"
                >
                  ! Passé
                </span>
              )}
              {mat === 'to_drink' && (
                <span
                  aria-label="À boire"
                  title="À boire"
                  className="w-2 h-2 rounded-full bg-[#f0b467]"
                />
              )}
              {mat === 'peak' && (
                <span
                  aria-label="À point"
                  title="À point / Apogée"
                  className="w-2 h-2 rounded-full bg-[#d9bd86]/80"
                />
              )}
            </div>
            {(secondaryLine || tertiaryLine) && (
              <div className="text-[12px] leading-[1.3] text-[#9e9286] space-y-0.5 pt-0.5">
                {secondaryLine && <p className="truncate">{secondaryLine}</p>}
                {tertiaryLine && tertiaryLine !== secondaryLine && (
                  <p className="truncate text-[#9a8d80]">{tertiaryLine}</p>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Generous vertical studio bottle showcase */}
        <div className="px-3.5 sm:px-4 pb-3 mt-auto">
          <div
            className={`relative h-48 sm:h-56 w-full rounded-xl overflow-hidden flex items-center justify-center ring-1 ${
              isReal
                ? 'bg-[#ffffff] ring-black/[0.06] shadow-inner'
                : 'bg-[#0e0c0b] ring-white/[0.06]'
            }`}
          >
            {imgFailed ? (
              <WineIcon className="w-10 h-10 text-[#9a8d80]" aria-hidden="true" />
            ) : (
              <img
                src={src}
                alt={`Bouteille ${wine.nom}`}
                referrerPolicy="no-referrer"
                loading="lazy"
                onError={() => setImgFailed(true)}
                className={
                  isReal
                    ? 'w-full h-full object-contain object-center p-2.5 group-hover:scale-[1.04] transition-transform duration-300'
                    : 'w-full h-full object-cover object-center group-hover:scale-[1.04] transition-transform duration-300'
                }
              />
            )}
          </div>
        </div>
      </button>

      {/* Quiet utility footer: casier location + quick Plan / -1 actions */}
      <div className="px-3.5 sm:px-4 py-2.5 border-t border-white/[0.05] bg-[#110f0d] flex items-center justify-between gap-2">
        <span className="text-[11px] text-[#8e8276] truncate tabular-nums">
          {slotLabel}
          {wine.estimation !== null ? ` · ${formatEuro(wine.estimation)}` : ''}
        </span>
        <div className="flex items-center gap-1.5 shrink-0">
          {wSlots.length > 0 && (
            <button
              type="button"
              onClick={onLocate}
              aria-label={`Voir ${wine.nom} sur le plan`}
              title="Voir sur le plan"
              className="w-9 h-9 rounded-full border border-white/[0.1] bg-white/[0.03] hover:border-[#c9a86c]/60 text-[#e0c38e] inline-flex items-center justify-center transition-colors cursor-pointer"
            >
              <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            disabled={wine.stock <= 0}
            onClick={onConsume}
            aria-label={`Sortir 1 bouteille de ${wine.nom}`}
            title="Sortir 1 bouteille (-1)"
            className="w-9 h-9 rounded-full border border-[#7c2434]/55 bg-[#241317] hover:bg-[#381d23] disabled:opacity-35 text-[#f0a8b5] inline-flex items-center justify-center transition-colors cursor-pointer"
          >
            <Minus className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>
    </article>
  );
}

export function SearchView({
  wines,
  slots,
  zones,
  unplaced = [],
  filterPreset,
  onClearFilterPreset,
  onSelectWine,
  onLocateOnPlan,
  onConsumeOne,
  onRegisterBackHandler,
}: SearchViewProps) {
  const [query, setQuery] = useState('');
  const [selectedSection, setSelectedSection] = useState<FilterSectionId | null>(null);
  const [selectedValue, setSelectedValue] = useState<string | null>(null);
  const [subColorFilter, setSubColorFilter] = useState<WineColor | ''>('');
  const [sectionSearch, setSectionSearch] = useState('');
  const [inStockOnly, setInStockOnly] = useState(true);
  const [sortBy, setSortBy] = useState<WineSortKey>('name_asc');
  const [visibleLimit, setVisibleLimit] = useState(60);
  const [layout, setLayout] = useState<WineListLayout>(() => {
    try {
      const saved = localStorage.getItem('caveau_vins_layout');
      if (saved === 'list' || saved === 'table' || saved === 'cards') return saved;
      return 'cards';
    } catch {
      return 'cards';
    }
  });

  useEffect(() => {
    setVisibleLimit(60);
  }, [query, selectedSection, selectedValue, subColorFilter, sortBy, inStockOnly]);

  const handleChangeLayout = (next: WineListLayout) => {
    setLayout(next);
    try {
      localStorage.setItem('caveau_vins_layout', next);
    } catch {
      // ignore
    }
  };

  // Handle preset navigation from Cave Camembert or Stats pie charts
  useEffect(() => {
    if (!filterPreset) return;
    setQuery('');
    setSectionSearch('');
    setInStockOnly(true);

    if (filterPreset.zone) {
      setSelectedSection('zone');
      setSelectedValue(filterPreset.zone);
      setSubColorFilter(filterPreset.color ?? '');
    } else if (filterPreset.color) {
      setSelectedSection('color');
      setSelectedValue(filterPreset.color);
      setSubColorFilter('');
    } else if (filterPreset.region) {
      setSelectedSection('region');
      setSelectedValue(filterPreset.region);
      setSubColorFilter('');
    } else if (filterPreset.maturity) {
      setSelectedSection('maturity');
      setSelectedValue(filterPreset.maturity);
      setSubColorFilter('');
    } else {
      setSelectedSection('all');
      setSelectedValue(null);
      setSubColorFilter('');
    }
    onClearFilterPreset?.();
  }, [filterPreset, onClearFilterPreset]);

  const slotsByVin = useMemo(() => {
    const map = new Map<string, CellarSlot[]>();
    for (const s of slots) {
      const list = map.get(s.idVin) ?? [];
      list.push(s);
      map.set(s.idVin, list);
    }
    return map;
  }, [slots]);

  const unplacedVinIds = useMemo(
    () => new Set(unplaced.map((u) => u.idVin)),
    [unplaced]
  );

  const winesById = useMemo(() => {
    const map = new Map<string, Wine>();
    for (const w of wines) map.set(w.idVin, w);
    return map;
  }, [wines]);

  // Scope base wines by stock toggle
  const scopedWines = useMemo(
    () => (inStockOnly ? wines.filter((w) => w.stock > 0) : wines),
    [wines, inStockOnly]
  );

  const totalScopeBottles = useMemo(
    () => scopedWines.reduce((acc, w) => acc + Math.max(0, w.stock), 0),
    [scopedWines]
  );

  // Build option rows for every PLOC filter category
  const sectionOptionsMap = useMemo(() => {
    const build = (
      keyFn: (w: Wine) => string[],
      labelFn: (val: string) => string = (v) => v,
      swatchFn?: (val: string) => string | undefined,
      sortFn?: (a: FilterOptionRow, b: FilterOptionRow) => number
    ): FilterOptionRow[] => {
      const acc = new Map<string, { refs: number; bottles: number; value: number }>();
      for (const w of scopedWines) {
        const keys = Array.from(new Set(keyFn(w)));
        for (const k of keys) {
          if (!k) continue;
          const prev = acc.get(k) ?? { refs: 0, bottles: 0, value: 0 };
          prev.refs += 1;
          prev.bottles += Math.max(0, w.stock);
          prev.value += (w.estimation ?? 0) * Math.max(0, w.stock);
          acc.set(k, prev);
        }
      }
      const rows: FilterOptionRow[] = Array.from(acc.entries()).map(([value, st]) => ({
        value,
        label: labelFn(value),
        references: st.refs,
        bottles: st.bottles,
        estimatedValue: st.value,
        swatchColor: swatchFn?.(value),
      }));
      return rows.sort(
        sortFn ?? ((a, b) => b.bottles - a.bottles || a.label.localeCompare(b.label, 'fr'))
      );
    };

    const color = build(
      (w) => [w.couleur],
      (v) => v,
      (v) => WINE_COLOR_TOKENS[v as WineColor]?.barFill,
      (a, b) =>
        WINE_COLORS.indexOf(a.value as WineColor) -
        WINE_COLORS.indexOf(b.value as WineColor)
    );

    const maturity = build(
      (w) => [getMaturityStatus(w.apogee)],
      (v) => MATURITY_LABELS[v as MaturityStatus] ?? v,
      (v) => MATURITY_COLORS[v as MaturityStatus],
      (a, b) =>
        (MATURITY_ORDER[a.value as MaturityStatus] ?? 9) -
        (MATURITY_ORDER[b.value as MaturityStatus] ?? 9)
    );

    const region = build((w) => [w.region.trim() || 'Non renseignée']);
    const appellation = build((w) => [w.appellation.trim() || 'Non renseignée']);
    const grape = build((w) => {
      const gs = extractWineGrapes(w.cepages);
      return gs.length > 0 ? gs : ['Non renseigné'];
    });
    const vintage = build(
      (w) => [w.millesime ? String(w.millesime) : 'NM'],
      (v) => (v === 'NM' ? 'Non millésimé (NM)' : v),
      undefined,
      (a, b) => {
        if (a.value === 'NM') return 1;
        if (b.value === 'NM') return -1;
        return Number(b.value) - Number(a.value);
      }
    );
    const producer = build((w) => [w.producteur.trim() || 'Non renseigné']);
    const country = build((w) => [w.pays.trim() || 'Non renseigné']);

    // Zones count actual bottles placed in each zone + "À placer" (respecting inStockOnly & using Map lookup)
    const zoneRows: FilterOptionRow[] = zones.map((z) => {
      const zSlots = slots.filter((s) => {
        if (s.zoneName !== z.nom) return false;
        if (!inStockOnly) return true;
        const w = winesById.get(s.idVin);
        return Boolean(w && w.stock > 0);
      });
      const refIds = new Set(zSlots.map((s) => s.idVin));
      let est = 0;
      for (const s of zSlots) {
        const w = winesById.get(s.idVin);
        if (w?.estimation) est += w.estimation;
      }
      return {
        value: z.nom,
        label: z.nom,
        references: refIds.size,
        bottles: zSlots.length,
        estimatedValue: est,
      };
    });
    const scopedUnplaced = inStockOnly
      ? unplaced.filter((u) => {
          const w = winesById.get(u.idVin);
          return Boolean(w && w.stock > 0);
        })
      : unplaced;
    if (scopedUnplaced.length > 0) {
      const unpRefs = new Set(scopedUnplaced.map((u) => u.idVin));
      let est = 0;
      for (const u of scopedUnplaced) {
        const w = winesById.get(u.idVin);
        if (w?.estimation) est += w.estimation;
      }
      zoneRows.push({
        value: '__unplaced__',
        label: 'À placer (non rangées)',
        references: unpRefs.size,
        bottles: scopedUnplaced.length,
        estimatedValue: est,
        swatchColor: '#5c5248',
      });
    }

    return {
      color,
      maturity,
      region,
      appellation,
      grape,
      vintage,
      zone: zoneRows,
      producer,
      country,
    } as Record<Exclude<FilterSectionId, 'all'>, FilterOptionRow[]>;
  }, [scopedWines, zones, slots, unplaced, winesById, inStockOnly]);

  // Determine current view mode in the 3-step PLOC drill-down flow
  const hasGlobalQuery = query.trim().length > 0;
  const activeView: 'hub' | 'section' | 'list' = hasGlobalQuery
    ? 'list'
    : selectedSection === 'all' || (selectedSection !== null && selectedValue !== null)
      ? 'list'
      : selectedSection !== null
        ? 'section'
        : 'hub';

  // Filter wines for Écran 3
  const filteredWines = useMemo(() => {
    const q = norm(query.trim());

    const matchesSection = (w: Wine): boolean => {
      if (!selectedSection || selectedSection === 'all' || selectedValue === null) return true;
      switch (selectedSection) {
        case 'color':
          return w.couleur === selectedValue;
        case 'maturity':
          return getMaturityStatus(w.apogee) === selectedValue;
        case 'region':
          return (w.region.trim() || 'Non renseignée') === selectedValue;
        case 'appellation':
          return (w.appellation.trim() || 'Non renseignée') === selectedValue;
        case 'grape': {
          const gs = extractWineGrapes(w.cepages);
          if (selectedValue === 'Non renseigné') return gs.length === 0;
          return gs.some((g) => norm(g) === norm(selectedValue));
        }
        case 'vintage':
          return (w.millesime ? String(w.millesime) : 'NM') === selectedValue;
        case 'producer':
          return (w.producteur.trim() || 'Non renseigné') === selectedValue;
        case 'country':
          return (w.pays.trim() || 'Non renseigné') === selectedValue;
        case 'zone': {
          const wSlots = slotsByVin.get(w.idVin) ?? [];
          if (selectedValue === '__unplaced__') {
            return unplacedVinIds.has(w.idVin) || (w.stock > 0 && wSlots.length === 0);
          }
          return wSlots.some((s) => s.zoneName === selectedValue);
        }
        default:
          return true;
      }
    };

    const list = scopedWines.filter((w) => {
      if (!hasGlobalQuery && !matchesSection(w)) return false;
      if (subColorFilter && w.couleur !== subColorFilter) return false;
      if (q) {
        const hay = norm(
          [
            w.nom,
            w.producteur,
            w.appellation,
            w.region,
            w.pays,
            w.cepages,
            w.tags,
            w.commentaires,
            w.cuvee,
            w.classement,
            w.reference,
            w.millesime ? String(w.millesime) : '',
          ].join(' ')
        );
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return [...list].sort((a, b) => {
      switch (sortBy) {
        case 'vintage_desc':
          return (b.millesime ?? -1) - (a.millesime ?? -1) || a.nom.localeCompare(b.nom, 'fr');
        case 'vintage_asc':
          return (a.millesime ?? 9999) - (b.millesime ?? 9999) || a.nom.localeCompare(b.nom, 'fr');
        case 'stock_desc':
          return b.stock - a.stock || a.nom.localeCompare(b.nom, 'fr');
        case 'note_desc':
          return (b.note ?? -1) - (a.note ?? -1) || a.nom.localeCompare(b.nom, 'fr');
        case 'price_desc':
          return (b.estimation ?? -1) - (a.estimation ?? -1) || a.nom.localeCompare(b.nom, 'fr');
        case 'maturity': {
          const ma = MATURITY_ORDER[getMaturityStatus(a.apogee)];
          const mb = MATURITY_ORDER[getMaturityStatus(b.apogee)];
          return ma - mb || a.nom.localeCompare(b.nom, 'fr');
        }
        case 'name_asc':
        default:
          return a.nom.localeCompare(b.nom, 'fr');
      }
    });
  }, [
    scopedWines,
    query,
    hasGlobalQuery,
    selectedSection,
    selectedValue,
    subColorFilter,
    sortBy,
    slotsByVin,
    unplacedVinIds,
  ]);

  const listTotals = useMemo(
    () => ({
      bottles: filteredWines.reduce((acc, w) => acc + Math.max(0, w.stock), 0),
      value: filteredWines.reduce((acc, w) => acc + (w.estimation ?? 0) * Math.max(0, w.stock), 0),
    }),
    [filteredWines]
  );

  // Selected value display label
  const activeValueLabel = useMemo(() => {
    if (!selectedSection || selectedSection === 'all' || !selectedValue) return '';
    if (selectedSection === 'maturity') return MATURITY_LABELS[selectedValue as MaturityStatus] ?? selectedValue;
    if (selectedSection === 'zone' && selectedValue === '__unplaced__') return 'À placer';
    if (selectedSection === 'vintage' && selectedValue === 'NM') return 'Non millésimé (NM)';
    return selectedValue;
  }, [selectedSection, selectedValue]);

  const formatSlotSummary = (wSlots: CellarSlot[]): string => {
    if (wSlots.length === 0) return 'À placer';
    const byZone = new Map<string, number>();
    for (const s of wSlots) {
      byZone.set(s.zoneName, (byZone.get(s.zoneName) ?? 0) + 1);
    }
    return Array.from(byZone.entries())
      .map(([name, count]) => (byZone.size > 1 || count > 1 ? `${name} (${count})` : name))
      .join(', ');
  };

  const openHub = () => {
    setSelectedSection(null);
    setSelectedValue(null);
    setSubColorFilter('');
    setSectionSearch('');
    setQuery('');
  };

  const openSection = (sec: FilterSectionId) => {
    setSelectedSection(sec);
    setSelectedValue(null);
    setSubColorFilter('');
    setSectionSearch('');
    setQuery('');
  };

  const openSectionValue = (sec: Exclude<FilterSectionId, 'all'>, val: string) => {
    setSelectedSection(sec);
    setSelectedValue(val);
    setSubColorFilter('');
    setQuery('');
  };

  useEffect(() => {
    if (!onRegisterBackHandler) return;
    onRegisterBackHandler(() => {
      if (query.trim().length > 0) {
        setQuery('');
        return true;
      }
      if (selectedSection !== null && selectedSection !== 'all' && selectedValue !== null) {
        setSelectedValue(null);
        setSubColorFilter('');
        return true;
      }
      if (selectedSection !== null) {
        setSelectedSection(null);
        setSelectedValue(null);
        setSubColorFilter('');
        setSectionSearch('');
        return true;
      }
      return false;
    });
    return () => onRegisterBackHandler(null);
  }, [onRegisterBackHandler, query, selectedSection, selectedValue]);

  // Current section options (filtered by local sectionSearch when many values)
  const currentSectionRows = useMemo(() => {
    if (!selectedSection || selectedSection === 'all') return [];
    const rows = sectionOptionsMap[selectedSection] ?? [];
    const sq = norm(sectionSearch.trim());
    if (!sq) return rows;
    return rows.filter((r) => norm(r.label).includes(sq));
  }, [selectedSection, sectionOptionsMap, sectionSearch]);

  const currentSectionChartSlices: PieSlice[] = useMemo(() => {
    if (!selectedSection || selectedSection === 'all') return [];
    const rows = sectionOptionsMap[selectedSection] ?? [];
    const positive = rows.filter((r) => r.bottles > 0);
    const maxSlices = 7;
    if (positive.length <= maxSlices) {
      return positive.map((r, i) => ({
        id: r.value,
        label: r.label,
        value: r.bottles,
        color: r.swatchColor ?? SECTION_CHART_PALETTE[i % SECTION_CHART_PALETTE.length],
      }));
    }
    const top = positive.slice(0, maxSlices - 1);
    const restBottles = positive.slice(maxSlices - 1).reduce((a, r) => a + r.bottles, 0);
    return [
      ...top.map((r, i) => ({
        id: r.value,
        label: r.label,
        value: r.bottles,
        color: r.swatchColor ?? SECTION_CHART_PALETTE[i % SECTION_CHART_PALETTE.length],
      })),
      { id: '__others__', label: 'Autres', value: restBottles, color: '#4c443c' },
    ];
  }, [selectedSection, sectionOptionsMap]);

  const activeSectionMeta =
    selectedSection && selectedSection !== 'all' ? SECTION_META[selectedSection] : null;

  return (
    <div className="space-y-6">
      {/* Persistent Top Header + Instant Search Bar (PLOC style) */}
      <div className="space-y-4 pb-5 border-b border-white/[0.06]">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div className="space-y-1.5 min-w-0">
            {/* Breadcrumb navigation when drilled into a section or list */}
            {activeView !== 'hub' && (
              <nav aria-label="Fil d’Ariane" className="flex items-center gap-1.5 text-xs text-[#9e9286]">
                <button
                  type="button"
                  onClick={openHub}
                  className="inline-flex items-center gap-1 text-[#c9a86c] hover:text-[#e3c994] transition-colors cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Mes vins</span>
                </button>
                {!hasGlobalQuery && activeSectionMeta && (
                  <>
                    <span aria-hidden="true" className="text-[#595047]">/</span>
                    {activeView === 'list' ? (
                      <button
                        type="button"
                        onClick={() => openSection(selectedSection!)}
                        className="hover:text-[#f4efe8] transition-colors cursor-pointer"
                      >
                        {activeSectionMeta.title}
                      </button>
                    ) : (
                      <span className="text-[#f4efe8]">{activeSectionMeta.title}</span>
                    )}
                  </>
                )}
                {!hasGlobalQuery && activeView === 'list' && activeValueLabel && (
                  <>
                    <span aria-hidden="true" className="text-[#595047]">/</span>
                    <span className="text-[#f4efe8] truncate">{activeValueLabel}</span>
                  </>
                )}
              </nav>
            )}

            <h1 className="font-serif text-3xl md:text-[42px] font-medium text-[#f4efe8] tracking-tight leading-none truncate">
              {hasGlobalQuery
                ? `Recherche « ${query.trim()} »`
                : activeView === 'hub'
                  ? 'Mes vins'
                  : activeView === 'section'
                    ? activeSectionMeta?.title ?? 'Catégorie'
                    : selectedSection === 'all'
                      ? 'Tous les vins'
                      : activeValueLabel}
            </h1>

            <p className="text-sm text-[#8e8276] tabular-nums">
              {activeView === 'list' ? (
                <>
                  {filteredWines.length} {filteredWines.length > 1 ? 'références' : 'référence'} ·{' '}
                  {listTotals.bottles} {listTotals.bottles > 1 ? 'bouteilles' : 'bouteille'}
                  {listTotals.value > 0 ? ` · ${formatEuro(listTotals.value)}` : ''}
                </>
              ) : (
                <>
                  {scopedWines.length} {scopedWines.length > 1 ? 'références' : 'référence'} ·{' '}
                  {totalScopeBottles} {totalScopeBottles > 1 ? 'bouteilles' : 'bouteille'}
                </>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <label className="flex items-center gap-2 px-3 min-h-[36px] rounded-full border border-white/[0.07] bg-[#12100e] text-xs text-[#bdb2a5] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={inStockOnly}
                onChange={(e) => setInStockOnly(e.target.checked)}
                className="accent-[#c9a86c] w-3.5 h-3.5 rounded"
              />
              <span className="whitespace-nowrap">En stock</span>
            </label>

            {activeView === 'list' && (
              <div
                role="group"
                aria-label="Présentation de la liste"
                className="flex items-center gap-1 p-1 rounded-full bg-white/[0.03] border border-white/[0.06]"
              >
                <button
                  type="button"
                  onClick={() => handleChangeLayout('cards')}
                  aria-pressed={layout === 'cards'}
                  className={`min-h-[30px] px-3 rounded-full text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    layout === 'cards'
                      ? 'bg-[#26201a] text-[#e3c994]'
                      : 'text-[#8e8276] hover:text-[#e6dfd5]'
                  }`}
                >
                  <LayoutPanelTop className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Cartes</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleChangeLayout('list')}
                  aria-pressed={layout === 'list'}
                  className={`min-h-[30px] px-3 rounded-full text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    layout === 'list'
                      ? 'bg-[#26201a] text-[#e3c994]'
                      : 'text-[#8e8276] hover:text-[#e6dfd5]'
                  }`}
                >
                  <LayoutList className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Liste</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleChangeLayout('table')}
                  aria-pressed={layout === 'table'}
                  className={`min-h-[30px] px-3 rounded-full text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    layout === 'table'
                      ? 'bg-[#26201a] text-[#e3c994]'
                      : 'text-[#8e8276] hover:text-[#e6dfd5]'
                  }`}
                >
                  <Table2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Tableau</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* PLOC instant search input */}
        <div className="relative">
          <Search
            className="w-4 h-4 text-[#8e8276] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Rechercher un vin, un domaine, une appellation, un cépage, un millésime…"
            aria-label="Rechercher dans la cave"
            className="w-full min-h-[46px] pl-11 pr-10 rounded-2xl bg-[#12100e] border border-white/[0.08] focus:border-[#c9a86c]/70 focus:outline-none text-sm text-[#f4efe8] placeholder:text-[#8e8276] transition-colors"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Effacer la recherche"
              className="absolute right-3.5 top-1/2 -translate-y-1/2 text-[#8e8276] hover:text-[#f4efe8] cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* ================= ÉCRAN 1 : HUB DE FILTRES PLOC ================= */}
      {activeView === 'hub' && (
        <div className="space-y-6">
          {/* Primary featured entry: Tous les vins */}
          <button
            type="button"
            onClick={() => openSection('all')}
            className="w-full rounded-2xl border border-[#c9a86c]/30 bg-gradient-to-r from-[#1d1712] via-[#16120f] to-[#12100e] hover:border-[#c9a86c]/60 px-5 py-4 flex items-center justify-between gap-4 transition-all cursor-pointer group text-left"
          >
            <div className="flex items-center gap-4 min-w-0">
              <div className="w-11 h-11 rounded-xl bg-[#2c2218] text-[#e3c994] flex items-center justify-center shrink-0">
                <Layers className="w-5 h-5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <div className="font-serif text-xl sm:text-2xl font-medium text-[#f4efe8] group-hover:text-[#e3c994] transition-colors">
                  Tous les vins
                </div>
                <div className="text-xs text-[#9e9286] mt-0.5">
                  Parcourir l’intégralité de votre cave en liste ou en tableau
                </div>
              </div>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <div className="text-right tabular-nums">
                <div className="font-mono text-sm font-medium text-[#f4efe8]">
                  {totalScopeBottles} bt
                </div>
                <div className="text-[11px] text-[#8e8276]">
                  {scopedWines.length} réf.
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-[#8e8276] group-hover:text-[#e3c994] transition-colors" aria-hidden="true" />
            </div>
          </button>

          {/* Action-oriented maturity shortcuts (replacing duplicate color pills) */}
          <div className="flex flex-wrap items-center gap-2">
            {(['past', 'to_drink', 'peak'] as MaturityStatus[]).map((status) => {
              const row = sectionOptionsMap.maturity.find((r) => r.value === status);
              const count = row?.bottles ?? 0;
              if (status === 'past' && count === 0) return null;
              const isPast = status === 'past';
              const isDrink = status === 'to_drink';
              const label = isPast
                ? 'Passées d’apogée'
                : isDrink
                  ? 'À boire cette année'
                  : 'À point';
              return (
                <button
                  key={status}
                  type="button"
                  onClick={() => openSectionValue('maturity', status)}
                  className={`min-h-[38px] px-3.5 rounded-full border text-xs inline-flex items-center gap-2 transition-colors cursor-pointer tabular-nums ${
                    isPast
                      ? 'bg-[#2a1518] hover:bg-[#381d22] border-[#c04459]/55 text-[#f4b0bc]'
                      : 'bg-[#12100e] hover:bg-[#1a1613] border-white/[0.08] hover:border-[#c9a86c]/45 text-[#f4efe8]'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`w-2.5 h-2.5 rounded-full ${
                      isPast ? 'bg-[#c04459]' : isDrink ? 'bg-[#e8a24f]' : 'bg-[#c9a86c]'
                    }`}
                  />
                  <span>{label}</span>
                  <span className="text-[#9a8d80] font-mono">{count}</span>
                </button>
              );
            })}
          </div>

          {/* PLOC Drill-down Category Sections Grid */}
          <div className="space-y-2.5">
            <h2 className="text-xs uppercase tracking-[0.14em] text-[#8e8276] px-1">
              Filtrer par catégorie
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {HUB_ORDER.map((sectionId) => {
                const meta = SECTION_META[sectionId];
                const Icon = meta.icon;
                const rows = sectionOptionsMap[sectionId] ?? [];
                const preview = rows
                  .slice(0, 3)
                  .map((r) => (sectionId === 'vintage' && r.value === 'NM' ? 'NM' : r.label))
                  .join(', ');

                return (
                  <button
                    key={sectionId}
                    type="button"
                    onClick={() => openSection(sectionId)}
                    className="rounded-2xl border border-white/[0.06] bg-[#12100e] hover:bg-[#171411] hover:border-white/[0.15] p-4 flex items-center justify-between gap-3.5 transition-all cursor-pointer group text-left"
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div
                        className={`w-11 h-11 rounded-xl ${meta.accentBg} ${meta.accentText} flex items-center justify-center shrink-0`}
                      >
                        <Icon className="w-5 h-5" aria-hidden="true" />
                      </div>
                      <div className="min-w-0">
                        <div className="font-serif text-xl font-medium text-[#f4efe8] group-hover:text-[#e3c994] transition-colors leading-tight">
                          {meta.title}
                        </div>
                        <div className="text-xs text-[#9a8d80] mt-1 truncate">
                          {preview || meta.description}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono text-xs text-[#c9a86c] bg-[#1e1812] border border-white/[0.06] px-2.5 py-1 rounded-full tabular-nums">
                        {rows.length}
                      </span>
                      <ChevronRight
                        className="w-4 h-4 text-[#9a8d80] group-hover:text-[#e3c994] transition-colors"
                        aria-hidden="true"
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* ================= ÉCRAN 2 : LISTE DES VALEURS D'UNE SECTION + CAMEMBERT ================= */}
      {activeView === 'section' && selectedSection && selectedSection !== 'all' && (
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_360px] gap-6 items-start">
          <div className="space-y-3">
            {/* Local filter within section when > 6 entries */}
            {(sectionOptionsMap[selectedSection]?.length ?? 0) > 6 && (
              <div className="relative">
                <Search
                  className="w-3.5 h-3.5 text-[#8e8276] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={sectionSearch}
                  onChange={(e) => setSectionSearch(e.target.value)}
                  placeholder={`Filtrer dans ${activeSectionMeta?.title.toLowerCase()}…`}
                  className="w-full min-h-[40px] pl-9 pr-4 rounded-xl bg-[#12100e] border border-white/[0.07] focus:border-[#c9a86c]/60 focus:outline-none text-xs text-[#f4efe8] placeholder:text-[#8e8276]"
                />
              </div>
            )}

            <div className="rounded-2xl border border-white/[0.06] bg-[#12100e] divide-y divide-white/[0.05] overflow-hidden">
              {currentSectionRows.length === 0 ? (
                <div className="p-8 text-center text-sm text-[#8e8276]">
                  Aucune entrée correspondante.
                </div>
              ) : (
                currentSectionRows.map((row, idx) => {
                  const maxBottles = Math.max(
                    1,
                    ...currentSectionRows.map((r) => r.bottles)
                  );
                  const pct = Math.max(row.bottles > 0 ? 4 : 0, (row.bottles / maxBottles) * 100);
                  const dotColor =
                    row.swatchColor ?? SECTION_CHART_PALETTE[idx % SECTION_CHART_PALETTE.length];

                  return (
                    <button
                      key={row.value}
                      type="button"
                      onClick={() => openSectionValue(selectedSection, row.value)}
                      className="w-full px-5 py-3.5 hover:bg-white/[0.03] transition-colors flex items-center justify-between gap-4 text-left cursor-pointer group"
                    >
                      <div className="flex-1 min-w-0 space-y-1.5">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            aria-hidden="true"
                            className="w-2.5 h-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: dotColor }}
                          />
                          <span className="font-medium text-sm text-[#f4efe8] group-hover:text-[#e3c994] transition-colors truncate">
                            {row.label}
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-white/[0.04] overflow-hidden max-w-xs ml-5">
                          <div
                            className="h-full rounded-full transition-all"
                            style={{ width: `${pct}%`, backgroundColor: dotColor }}
                          />
                        </div>
                      </div>

                      <div className="flex items-center gap-3 shrink-0 tabular-nums">
                        <div className="text-right">
                          <div className="font-mono text-xs sm:text-sm text-[#f4efe8] font-medium">
                            {row.bottles} bt
                          </div>
                          <div className="text-[11px] text-[#8e8276]">
                            {row.references} {row.references > 1 ? 'réf.' : 'réf.'}
                            {row.estimatedValue > 0 ? ` · ${formatEuro(row.estimatedValue)}` : ''}
                          </div>
                        </div>
                        <ChevronRight
                          className="w-4 h-4 text-[#9a8d80] group-hover:text-[#e3c994] transition-colors"
                          aria-hidden="true"
                        />
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Right side: Camembert breakdown of the selected section */}
          <aside className="rounded-2xl border border-white/[0.06] bg-[#12100e] p-5 space-y-4 lg:sticky lg:top-20">
            <h2 className="font-serif text-xl font-medium text-[#f4efe8]">
              Aperçu en camembert
            </h2>
            <PieChart
              slices={currentSectionChartSlices}
              size={156}
              innerRadiusRatio={0}
              ariaLabel={`Camembert par ${activeSectionMeta?.singular.toLowerCase() ?? 'catégorie'}`}
              emptyLabel="Aucune bouteille"
              showLegend={false}
              onSliceClick={(slice) => {
                if (slice.id === '__others__') return;
                openSectionValue(selectedSection, slice.id);
              }}
            />
            <div className="space-y-1.5 pt-1">
              {currentSectionChartSlices.map((slice) => {
                const total = Math.max(
                  1,
                  currentSectionChartSlices.reduce((a, s) => a + s.value, 0)
                );
                return (
                  <button
                    key={slice.id}
                    type="button"
                    disabled={slice.id === '__others__'}
                    onClick={() => openSectionValue(selectedSection, slice.id)}
                    className={`w-full flex items-center justify-between gap-2 px-2 py-1 rounded-lg text-xs text-left transition-colors ${
                      slice.id === '__others__'
                        ? 'opacity-75 cursor-default'
                        : 'hover:bg-white/[0.04] cursor-pointer'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <span
                        aria-hidden="true"
                        className="w-2.5 h-2.5 rounded-sm shrink-0"
                        style={{ backgroundColor: slice.color }}
                      />
                      <span className="text-[#f4efe8] truncate">{slice.label}</span>
                    </span>
                    <span className="font-mono tabular-nums text-[#8e8276] shrink-0">
                      {Math.round((slice.value / total) * 100)}%
                    </span>
                  </button>
                );
              })}
            </div>
          </aside>
        </div>
      )}

      {/* ================= ÉCRAN 3 : LISTE DES VINS CONCERNÉS ================= */}
      {activeView === 'list' && (
        <div className="space-y-4">
          {/* PLOC Signature active filter summary strip: Parent · Active Chip · Bottle Counter */}
          {!hasGlobalQuery && (
            <div className="flex items-center justify-between gap-3 py-2.5 px-4 rounded-2xl bg-[#12100e] border border-white/[0.06]">
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={() =>
                    selectedSection && selectedSection !== 'all'
                      ? openSection(selectedSection)
                      : openHub()
                  }
                  className="text-xs sm:text-sm text-[#8e8276] hover:text-[#f4efe8] transition-colors inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5 text-[#c9a86c]" aria-hidden="true" />
                  <span>{activeSectionMeta ? activeSectionMeta.title : 'Catalogue'}</span>
                </button>
                <span className="min-h-[28px] px-3.5 py-0.5 rounded-full bg-[#241d15] border border-[#c9a86c]/40 text-xs sm:text-sm font-medium text-[#e3c994] truncate">
                  {selectedSection === 'all' ? 'Tous les vins' : activeValueLabel}
                </span>
              </div>

              <div
                className="min-h-[28px] px-3 rounded-full bg-[#1d1916] border border-white/[0.08] inline-flex items-center gap-1.5 shrink-0 tabular-nums"
                title={`${listTotals.bottles} bouteilles au total dans cette sélection`}
              >
                <span className="font-mono text-xs sm:text-sm font-semibold text-[#f4efe8]">
                  {listTotals.bottles}
                </span>
                <BottleGlyph className="w-2.5 h-4 text-[#c9a86c] rotate-12" />
              </div>
            </div>
          )}

          {/* Compact refinement bar inside list: quick color chips + sort */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {selectedSection !== 'color' && (
                <>
                  <button
                    type="button"
                    onClick={() => setSubColorFilter('')}
                    className={`min-h-[30px] px-3 rounded-full text-xs border transition-colors cursor-pointer ${
                      subColorFilter === ''
                        ? 'bg-white/[0.08] text-[#f4efe8] border-[#c9a86c]/55'
                        : 'bg-[#12100e] text-[#9e9286] border-white/[0.07] hover:text-[#f4efe8]'
                    }`}
                  >
                    Toutes couleurs
                  </button>
                  {WINE_COLORS.map((c) => {
                    const tok = WINE_COLOR_TOKENS[c];
                    const active = subColorFilter === c;
                    return (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setSubColorFilter(active ? '' : c)}
                        className={`min-h-[30px] px-3 rounded-full text-xs border inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                          active
                            ? 'bg-white/[0.08] text-[#f4efe8] border-[#c9a86c]/55'
                            : 'bg-[#12100e] text-[#9e9286] border-white/[0.07] hover:text-[#f4efe8]'
                        }`}
                      >
                        <span aria-hidden="true" className={`w-2 h-2 rounded-full ${tok.swatchBg}`} />
                        <span>{c}</span>
                      </button>
                    );
                  })}
                </>
              )}
              {selectedSection === 'color' && (
                <button
                  type="button"
                  onClick={() => openSection('color')}
                  className="min-h-[30px] px-3 rounded-full text-xs border border-white/[0.08] bg-[#12100e] text-[#e3c994] hover:border-[#c9a86c]/55 cursor-pointer"
                >
                  Changer de couleur
                </button>
              )}
            </div>

            <div className="relative shrink-0 flex items-center self-start md:self-auto">
              <ArrowUpDown
                className="w-3.5 h-3.5 text-[#8e8276] absolute left-3 pointer-events-none"
                aria-hidden="true"
              />
              <select
                aria-label="Trier la liste des vins"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as WineSortKey)}
                className="min-h-[34px] pl-8 pr-3.5 rounded-full bg-[#12100e] border border-white/[0.08] focus:border-[#c9a86c]/70 focus:outline-none text-xs text-[#f4efe8]"
              >
                <option value="name_asc">Nom (A → Z)</option>
                <option value="vintage_desc">Millésime (récent)</option>
                <option value="vintage_asc">Millésime (ancien)</option>
                <option value="maturity">Apogée (à boire)</option>
                <option value="stock_desc">Stock (décroissant)</option>
                <option value="price_desc">Estimation (décroissant)</option>
                <option value="note_desc">Note (décroissant)</option>
              </select>
            </div>
          </div>

          {filteredWines.length === 0 ? (
            <div className="rounded-2xl border border-white/[0.06] bg-[#12100e] p-12 text-center space-y-3">
              <p className="font-serif text-2xl text-[#f4efe8]">Aucun vin trouvé</p>
              <p className="text-sm text-[#8e8276]">
                Aucun flacon ne correspond à cette sélection.
              </p>
              <button
                type="button"
                onClick={openHub}
                className="min-h-[38px] px-4 rounded-full border border-[#c9a86c]/40 text-xs text-[#e3c994] hover:bg-[#c9a86c]/10 cursor-pointer"
              >
                Retour aux filtres
              </button>
            </div>
          ) : layout === 'cards' ? (
            /* PLOC Signature Vertical Bottle Card Grid */
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4 items-stretch">
              {filteredWines.slice(0, visibleLimit).map((w) => {
                const wSlots = slotsByVin.get(w.idVin) ?? [];
                const slotLabel = formatSlotSummary(wSlots);
                return (
                  <PlocWineCard
                    key={w.idVin}
                    wine={w}
                    wSlots={wSlots}
                    slotLabel={slotLabel}
                    onOpen={() => onSelectWine(w, wSlots[0])}
                    onLocate={() => onLocateOnPlan(w)}
                    onConsume={() => onConsumeOne(w, wSlots[0])}
                  />
                );
              })}
            </div>
          ) : layout === 'list' ? (
            /* PLOC Signature Clean Wine List Rows */
            <div className="rounded-2xl border border-white/[0.06] bg-[#12100e] divide-y divide-white/[0.05] overflow-hidden">
              {filteredWines.slice(0, visibleLimit).map((w) => {
                const tok = WINE_COLOR_TOKENS[w.couleur];
                const mat = getMaturityStatus(w.apogee);
                const formatBadge = getBottleFormatBadge(w.formatBouteille);
                const wSlots = slotsByVin.get(w.idVin) ?? [];
                const slotLabel = formatSlotSummary(wSlots);

                return (
                  <div
                    key={w.idVin}
                    className="p-3.5 sm:px-5 sm:py-4 hover:bg-white/[0.025] transition-colors flex items-center justify-between gap-3 sm:gap-4"
                  >
                    <button
                      type="button"
                      onClick={() => onSelectWine(w, wSlots[0])}
                      className="flex items-center gap-3.5 sm:gap-4 flex-1 min-w-0 text-left group cursor-pointer"
                    >
                      <WineBottleThumb wine={w} size="sm" />
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span
                            aria-hidden="true"
                            className={`w-2 h-2 rounded-full shrink-0 ${tok.swatchBg}`}
                          />
                          <h2 className="font-serif text-lg sm:text-xl leading-tight text-[#f4efe8] group-hover:text-[#e3c994] transition-colors truncate">
                            {w.nom}
                          </h2>
                          <span className="font-mono text-xs tabular-nums text-[#d9bd86] px-2 py-0.5 rounded-full bg-[#1e1812] border border-white/[0.06] shrink-0">
                            {w.millesime ?? 'NM'}
                          </span>
                          {formatBadge && (
                            <span
                              title={formatBadge.label}
                              className="px-1.5 py-0.5 rounded bg-[#241c13] border border-[#c9a86c]/40 font-mono text-[10px] font-semibold text-[#e3c994] leading-none shrink-0"
                            >
                              {formatBadge.short}
                            </span>
                          )}
                        </div>

                        <p className="text-xs text-[#9e9286] truncate">
                          {[w.producteur, w.appellation || w.region, w.cepages]
                            .filter(Boolean)
                            .join(' · ') || w.couleur}
                        </p>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-[#9a8d80] tabular-nums">
                          {mat === 'past' ? (
                            <span className="text-[#f094a3] font-medium">! Passé{w.apogee ? ` · ${w.apogee.replace(/\s*-\s*/, '–')}` : ''}</span>
                          ) : mat === 'to_drink' ? (
                            <span className="text-[#f0b467]">◆ À boire{w.apogee ? ` · ${w.apogee.replace(/\s*-\s*/, '–')}` : ''}</span>
                          ) : mat === 'peak' ? (
                            <span className="text-[#d9bd86]">◇ Apogée{w.apogee ? ` · ${w.apogee.replace(/\s*-\s*/, '–')}` : ''}</span>
                          ) : w.apogee ? (
                            <span className="font-mono">{w.apogee.replace(/\s*-\s*/, '–')}</span>
                          ) : null}
                          {w.estimation !== null && (
                            <span className="font-mono">{formatEuro(w.estimation)}</span>
                          )}
                          <span className="text-[#9a8d80]">{slotLabel}</span>
                        </div>
                      </div>
                    </button>

                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono tabular-nums text-xs sm:text-sm font-medium text-[#f4efe8] px-2.5 py-1 rounded-full bg-white/[0.04] border border-white/[0.06] whitespace-nowrap">
                        {w.stock} bt
                      </span>

                      {wSlots.length > 0 && (
                        <button
                          type="button"
                          onClick={() => onLocateOnPlan(w)}
                          aria-label={`Voir ${w.nom} sur le plan`}
                          title="Voir sur le plan"
                          className="hidden sm:inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-full border border-white/[0.08] bg-white/[0.025] hover:border-[#c9a86c]/55 text-[#e0c38e] transition-colors cursor-pointer"
                        >
                          <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={w.stock <= 0}
                        onClick={() => onConsumeOne(w, wSlots[0])}
                        aria-label={`Sortir 1 bouteille de ${w.nom}`}
                        title="Sortir 1 bouteille (-1)"
                        className="min-h-[38px] min-w-[38px] rounded-full border border-[#7c2434]/50 bg-[#241317] hover:bg-[#381d23] disabled:opacity-35 text-[#f0a8b5] inline-flex items-center justify-center transition-colors cursor-pointer"
                      >
                        <Minus className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            /* Dense table view */
            <div className="rounded-2xl border border-white/[0.06] bg-[#12100e] overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-white/[0.06] text-xs text-[#9a8d80]">
                    <th className="py-3.5 px-4 font-medium">Vin / Producteur</th>
                    <th className="py-3.5 px-3 font-medium">Couleur</th>
                    <th className="py-3.5 px-3 font-medium">Mill.</th>
                    <th className="py-3.5 px-3 font-medium">Région · Appellation</th>
                    <th className="py-3.5 px-3 font-medium">Casier</th>
                    <th className="py-3.5 px-3 font-medium">Apogée</th>
                    <th className="py-3.5 px-3 font-medium text-right">Stock</th>
                    <th className="py-3.5 px-3 font-medium text-right">Est.</th>
                    <th className="py-3.5 px-4 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05] text-sm">
                  {filteredWines.slice(0, visibleLimit).map((w) => {
                    const tok = WINE_COLOR_TOKENS[w.couleur];
                    const mat = getMaturityStatus(w.apogee);
                    const formatBadge = getBottleFormatBadge(w.formatBouteille);
                    const wSlots = slotsByVin.get(w.idVin) ?? [];
                    return (
                      <tr key={w.idVin} className="hover:bg-white/[0.025] transition-colors">
                        <td className="py-3 px-4">
                          <button
                            type="button"
                            onClick={() => onSelectWine(w, wSlots[0])}
                            className="flex items-center gap-3 text-left group cursor-pointer"
                          >
                            <WineBottleThumb wine={w} size="xs" />
                            <div className="min-w-0">
                              <div className="font-medium text-[#f4efe8] group-hover:text-[#d9bd86] transition-colors flex items-center gap-1.5">
                                <span>{w.nom}</span>
                                {formatBadge && (
                                  <span
                                    title={formatBadge.label}
                                    className="px-1.5 py-0.5 rounded bg-[#241c13] border border-[#c9a86c]/40 font-mono text-[10px] font-semibold text-[#e3c994] leading-none"
                                  >
                                    {formatBadge.short}
                                  </span>
                                )}
                              </div>
                              <div className="text-xs text-[#9a8d80] mt-0.5 truncate">
                                {w.producteur || 'Producteur non renseigné'}
                              </div>
                            </div>
                          </button>
                        </td>
                        <td className="py-3 px-3 text-xs whitespace-nowrap">
                          <span className={tok.textAccent}>{w.couleur}</span>
                        </td>
                        <td className="py-3 px-3 font-mono tabular-nums text-xs text-[#f4efe8] whitespace-nowrap">
                          {w.millesime ?? 'NM'}
                        </td>
                        <td className="py-3 px-3 text-xs text-[#bdb2a5]">
                          {[w.region, w.appellation].filter(Boolean).join(' · ') || '—'}
                        </td>
                        <td className="py-3 px-3 text-xs text-[#9e9286] whitespace-nowrap">
                          {formatSlotSummary(wSlots)}
                        </td>
                        <td className="py-3 px-3 text-xs whitespace-nowrap">
                          {mat === 'past' ? (
                            <span className="text-[#f094a3] font-medium">! {w.apogee || 'Passé'}</span>
                          ) : mat === 'to_drink' ? (
                            <span className="text-[#f0b467]">◆ {w.apogee || 'À boire'}</span>
                          ) : mat === 'peak' ? (
                            <span className="text-[#d9bd86]">◇ {w.apogee || 'À point'}</span>
                          ) : (
                            <span className="text-[#9a8d80] font-mono tabular-nums">
                              {w.apogee || MATURITY_LABELS[mat]}
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-xs text-[#f4efe8]">
                          {w.stock}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-xs text-[#bdb2a5] whitespace-nowrap">
                          <div>{w.estimation !== null ? formatEuro(w.estimation) : '—'}</div>
                          {w.estimation !== null &&
                            w.estimation > 0 &&
                            w.prixAchat !== null &&
                            w.prixAchat !== undefined &&
                            w.prixAchat > 0 && (() => {
                              const diff = w.estimation - w.prixAchat;
                              if (Math.abs(diff) < 0.01) return null;
                              return (
                                <div
                                  title={`Achat : ${formatEuro(w.prixAchat)}`}
                                  className={`text-[10px] mt-0.5 ${
                                    diff > 0 ? 'text-[#8fd1a6]' : 'text-[#f094a3]'
                                  }`}
                                >
                                  {formatSignedEuro(diff)}
                                </div>
                              );
                            })()}
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex items-center justify-end gap-1.5">
                            {wSlots.length > 0 && (
                              <button
                                type="button"
                                onClick={() => onLocateOnPlan(w)}
                                aria-label={`Voir ${w.nom} sur le plan`}
                                className="min-h-[38px] px-3 rounded-full border border-white/[0.08] bg-white/[0.03] hover:border-[#c9a86c]/55 text-xs text-[#e0c38e] inline-flex items-center gap-1 whitespace-nowrap transition-colors cursor-pointer"
                              >
                                <MapPin className="w-3 h-3" aria-hidden="true" />
                                <span>Plan</span>
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={w.stock <= 0}
                              onClick={() => onConsumeOne(w, wSlots[0])}
                              aria-label={`Sortir 1 bouteille de ${w.nom}`}
                              title="Sortir 1 bouteille (-1)"
                              className="min-h-[38px] min-w-[38px] rounded-full border border-[#7c2434]/50 bg-[#241317] hover:bg-[#381d23] disabled:opacity-35 text-[#f0a8b5] inline-flex items-center justify-center transition-colors cursor-pointer"
                            >
                              <Minus className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {filteredWines.length > visibleLimit && (
            <div className="pt-2 text-center">
              <button
                type="button"
                onClick={() => setVisibleLimit((prev) => prev + 60)}
                className="min-h-[42px] px-6 rounded-full border border-white/[0.1] bg-[#12100e] hover:border-[#c9a86c]/55 text-xs font-medium text-[#e3c994] transition-colors cursor-pointer"
              >
                Afficher la suite ({filteredWines.length - visibleLimit} restante{filteredWines.length - visibleLimit > 1 ? 's' : ''})
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
