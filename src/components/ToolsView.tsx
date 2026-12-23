import { useState, useRef, useEffect } from 'react';
import {
  Upload,
  Download,
  FileSpreadsheet,
  FileJson,
  Check,
  AlertCircle,
  RotateCcw,
  Trash2,
  Sparkles,
  Loader2,
  Wand2,
  ImagePlus,
  Camera,
  Search,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import type { CellarData, ImportMode, ImportSummary, Wine } from '../types/cellar';
import {
  decodeCsvBytes,
  detectPlocFileKind,
  exportCavesCsv,
  exportProducteursCsv,
  exportVinsCsv,
  importPlocFiles,
  parseCsvRecords,
} from '../utils/plocParser';
import { checkGeminiStatus, readImageAsDataUrl } from '../utils/geminiClient';
import { hasRealBottlePhoto } from '../utils/photoClient';

const RACK_IMG = '/src/assets/images/cellar_rack_accent_1797782899688.jpg';

interface LoadedFile {
  name: string;
  content: string;
  rows: number;
  encoding: string;
}

interface ToolsViewProps {
  cellar: CellarData;
  incompleteCount: number;
  batchRunning: boolean;
  batchProgress: { done: number; total: number } | null;
  missingRealPhotosCount: number;
  photoBatchRunning: boolean;
  photoBatchProgress: { done: number; total: number } | null;
  onImportResult: (data: CellarData, summary: ImportSummary) => void;
  onRestoreJson: (data: CellarData) => void;
  onResetDemo: () => void;
  onClearAll: () => void;
  onRunBatchEnrich: (overwriteExisting: boolean) => void;
  onCancelBatchEnrich: () => void;
  onRunBatchPhotos: (overwriteExisting: boolean) => void;
  onCancelBatchPhotos: () => void;
  onOpenRealPhotoPicker: (wine: Wine) => void;
  onUpdateWinePhoto: (
    wine: Wine,
    photoUrl: string,
    photoSource?: 'manual' | 'web' | 'studio',
    photoSourceDomain?: string
  ) => void;
  onRepairEncoding: () => void;
  onBackfillFromCsv: (csvText: string, fileName: string, mapEstimationToPurchasePrice?: boolean) => void;
  onNotify: (message: string, kind?: 'success' | 'error' | 'info') => void;
}

function downloadFile(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function ToolsView({
  cellar,
  incompleteCount,
  batchRunning,
  batchProgress,
  missingRealPhotosCount,
  photoBatchRunning,
  photoBatchProgress,
  onImportResult,
  onRestoreJson,
  onResetDemo,
  onClearAll,
  onRunBatchEnrich,
  onCancelBatchEnrich,
  onRunBatchPhotos,
  onCancelBatchPhotos,
  onOpenRealPhotoPicker,
  onUpdateWinePhoto,
  onRepairEncoding,
  onBackfillFromCsv,
  onNotify,
}: ToolsViewProps) {
  const [vinsFile, setVinsFile] = useState<LoadedFile | null>(null);
  const [cavesFile, setCavesFile] = useState<LoadedFile | null>(null);
  const [producteursFile, setProducteursFile] = useState<LoadedFile | null>(null);
  const [importMode, setImportMode] = useState<ImportMode>('merge');
  const [overwriteAi, setOverwriteAi] = useState(false);
  const [overwritePhotos, setOverwritePhotos] = useState(false);
  const [backfillAsPurchasePrice, setBackfillAsPurchasePrice] = useState(false);
  const [showMissingPhotos, setShowMissingPhotos] = useState(false);
  const uploadTargetRef = useRef<Wine | null>(null);
  const singlePhotoInputRef = useRef<HTMLInputElement>(null);
  const backfillInputRef = useRef<HTMLInputElement>(null);
  const [summary, setSummary] = useState<ImportSummary | null>(null);
  const [importError, setImportError] = useState('');
  const [geminiReady, setGeminiReady] = useState<boolean | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);

  const multiInputRef = useRef<HTMLInputElement>(null);
  const jsonInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    checkGeminiStatus().then(setGeminiReady);
  }, []);

  const handleReadCsvFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setImportError('');
    setSummary(null);

    const unrecognized: string[] = [];

    for (const file of Array.from(files)) {
      const buffer = await file.arrayBuffer();
      const { text: content, encoding } = decodeCsvBytes(buffer);
      const { headers, records } = parseCsvRecords(content);
      const kind = detectPlocFileKind(file.name, headers);
      const loaded: LoadedFile = { name: file.name, content, rows: records.length, encoding };

      if (kind === 'vins') setVinsFile(loaded);
      else if (kind === 'caves') setCavesFile(loaded);
      else if (kind === 'producteurs') setProducteursFile(loaded);
      else unrecognized.push(file.name);
    }

    if (unrecognized.length > 0) {
      setImportError(
        `Format non reconnu pour : ${unrecognized.join(', ')}. Utilisez les exports PLOC Vins (2).csv, Caves.csv ou Producteurs.csv.`
      );
    }
  };

  const handleRunImport = () => {
    if (!vinsFile && !cavesFile && !producteursFile) {
      setImportError('Chargez au moins un fichier CSV PLOC avant d’importer.');
      return;
    }
    setImportError('');
    try {
      const result = importPlocFiles(cellar, {
        vinsCsv: vinsFile?.content,
        cavesCsv: cavesFile?.content,
        producteursCsv: producteursFile?.content,
        mode: importMode,
      });
      setSummary(result.summary);
      onImportResult(result.data, result.summary);
      setVinsFile(null);
      setCavesFile(null);
      setProducteursFile(null);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Erreur lors de l’import CSV.');
    }
  };

  const handleDownloadSamples = () => {
    const sampleProds = [
      'Nom;Contact principal;Adresse;Complément;Code postal;Ville;Pays;Email;Site web;Téléphone;Portable;Fax;Commentaires;IdContact',
      'Château de Beaucastel;Famille Perrin;Chemin de Beaucastel;;84350;Courthézon;France;contact@beaucastel.com;;;;;;P-EX1',
      'Domaine Faiveley;Erwan Faiveley;8 Rue du Tribourg;;21700;Nuits-Saint-Georges;France;;;;;;;P-EX2',
    ].join('\n');
    const sampleVins = [
      "Nom du vin;Millésime;Couleur;Stock;Stock (en cave);Producteur;Pays;Région;Appellation;Cépages;Format de bouteille;Classement;Cuvée;Degré d'alcool;Référence;Tags;Apogée;T° de service;Estimation;Note;Commentaires;IdVin;IdContact;IdDocument;IdDocumentCouverture",
      'Châteauneuf-du-Pape;2019;Rouge;3;2;;France;Rhône;Châteauneuf-du-Pape;Grenache, Mourvèdre, Syrah;75 cl;;Classique;"14,5";EX-CDP;garde, gibier;2025 - 2036;16-17°C;"85,00";18;Épicé et soyeux.;V-EX1;P-EX1;;',
      'Mercurey 1er Cru Clos des Myglands;2021;Rouge;2;1;;France;Bourgogne;Mercurey 1er Cru;Pinot Noir;75 cl;Premier Cru;Clos des Myglands;"13,5";EX-MER;volaille;2024 - 2029;15°C;"42,50";16,5;Fruit rouge croquant.;V-EX2;P-EX2;;',
    ].join('\n');
    const sampleCaves = [
      'Nom;Ligne;Colonne;Nom du vin;Millésime;IdVin',
      'Casier droite;1;1;Châteauneuf-du-Pape;2019;V-EX1',
      'Casier droite;1;2;Châteauneuf-du-Pape;2019;V-EX1',
      'Casier droite;2;1;Mercurey 1er Cru Clos des Myglands;2021;V-EX2',
      'Casier droite;2;2;;;',
      'Casier droite;2;3;;;',
    ].join('\n');
    downloadFile('\uFEFF' + sampleVins, 'Vins (2).csv', 'text/csv;charset=utf-8');
    downloadFile('\uFEFF' + sampleCaves, 'Caves.csv', 'text/csv;charset=utf-8');
    downloadFile('\uFEFF' + sampleProds, 'Producteurs.csv', 'text/csv;charset=utf-8');
    onNotify('3 fichiers CSV d’exemple PLOC téléchargés.', 'info');
  };

  const handleExportJson = () => {
    const json = JSON.stringify(cellar, null, 2);
    const stamp = new Date().toISOString().slice(0, 10);
    downloadFile(json, `gusdarkcellar-sauvegarde-${stamp}.json`, 'application/json');
    onNotify('Sauvegarde JSON complète exportée.');
  };

  const handleExportJsonLight = () => {
    const slim: CellarData = {
      ...cellar,
      wines: cellar.wines.map(({ photoUrl: _p, photoSource: _s, photoSourceDomain: _d, ...rest }) => rest),
    };
    const json = JSON.stringify(slim, null, 2);
    const stamp = new Date().toISOString().slice(0, 10);
    downloadFile(json, `gusdarkcellar-sauvegarde-legere-${stamp}.json`, 'application/json');
    onNotify('Sauvegarde JSON légère (sans photos) exportée.');
  };

  const handleBackfillCsvPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const buffer = await file.arrayBuffer();
      const { text } = decodeCsvBytes(buffer);
      onBackfillFromCsv(text, file.name, backfillAsPurchasePrice);
    } catch {
      onNotify('Impossible de lire ce fichier CSV.', 'error');
    }
  };

  const handleRestoreJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as CellarData;
      if (!parsed || !Array.isArray(parsed.wines) || !Array.isArray(parsed.zones)) {
        throw new Error('Fichier JSON invalide.');
      }
      onRestoreJson(parsed);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Erreur import JSON.', 'error');
    }
    e.target.value = '';
  };

  const handleExportPlocCsv = () => {
    downloadFile(exportVinsCsv(cellar), 'Vins (2).csv', 'text/csv;charset=utf-8');
    downloadFile(exportCavesCsv(cellar), 'Caves.csv', 'text/csv;charset=utf-8');
    downloadFile(exportProducteursCsv(cellar), 'Producteurs.csv', 'text/csv;charset=utf-8');
    onNotify('3 fichiers CSV compatibles PLOC exportés.');
  };

  const slots = [
    { key: 'vins', title: 'Vins (2).csv', desc: 'Clé IdVin · Fiche & Stock', file: vinsFile },
    { key: 'caves', title: 'Caves.csv', desc: 'Dimensions & placements', file: cavesFile },
    { key: 'producteurs', title: 'Producteurs.csv', desc: 'Clé IdContact · Domaines', file: producteursFile },
  ];

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="relative rounded-2xl overflow-hidden border border-cellar-border min-h-[150px] flex items-end bg-[#0d0f12] shadow-sm">
        <img
          src={RACK_IMG}
          alt="Bouteilles anciennes alignées dans un casier en bois sombre"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-50"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-r from-[#0d0f12]/92 via-[#0d0f12]/78 to-[#0d0f12]/38"
        />
        <div className="relative z-10 p-6 md:p-7 space-y-1">
          <h1 className="font-serif text-3xl md:text-[42px] font-medium text-[#f5f6f8] leading-tight">
            Outils & données
          </h1>
          <p className="text-sm text-[#d8dce3]">
            Sauvegarde locale sur votre appareil, import/export de fichiers et enrichissement de vos fiches.
          </p>
        </div>
      </div>

      {/* 1. PLOC Native Importer */}
      <section className="rounded-2xl border border-cellar-border bg-cellar-surface p-6 space-y-5 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-serif text-2xl font-medium text-cellar-text">
              Import / Export compatible PLOC
            </h2>
            <p className="text-xs text-cellar-secondary mt-1">
              Détection automatique du séparateur (, ; ou tab), de l’encodage et liaison des vins avec leurs domaines.
            </p>
          </div>
          <button
            type="button"
            onClick={handleDownloadSamples}
            className="text-xs text-cellar-gold hover:text-cellar-gold-soft underline self-start sm:self-auto whitespace-nowrap cursor-pointer"
          >
            Télécharger 3 CSV d’exemple
          </button>
        </div>

        {/* Upload drop zone */}
        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            handleReadCsvFiles(e.dataTransfer.files);
          }}
          className="rounded-2xl border border-dashed border-cellar-border bg-cellar-elevated/45 p-6 text-center space-y-3"
        >
          <Upload className="w-6 h-6 text-cellar-gold mx-auto" aria-hidden="true" />
          <div className="text-sm text-cellar-text">
            Déposez vos fichiers <strong className="font-medium">Vins (2).csv</strong>,{' '}
            <strong className="font-medium">Caves.csv</strong> et{' '}
            <strong className="font-medium">Producteurs.csv</strong>
          </div>
          <button
            type="button"
            onClick={() => multiInputRef.current?.click()}
            className="min-h-[40px] px-5 rounded-full border border-cellar-border bg-cellar-surface hover:bg-cellar-hover text-xs font-medium text-cellar-text transition-colors cursor-pointer"
          >
            Choisir 1 à 3 fichiers CSV
          </button>
          <input
            ref={multiInputRef}
            type="file"
            accept=".csv,text/csv"
            multiple
            onChange={(e) => {
              handleReadCsvFiles(e.target.files);
              e.target.value = '';
            }}
            className="hidden"
          />
        </div>

        {/* Loaded files status */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {slots.map((s) => (
            <div
              key={s.key}
              className={`rounded-lg border p-3.5 text-xs ${
                s.file
                  ? 'border-[#b5893a]/55 dark:border-[#dfb976]/55 bg-amber-50/75 dark:bg-[#201b15]'
                  : 'border-cellar-border bg-cellar-elevated/60'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-cellar-text">{s.title}</span>
                {s.file && <Check className="w-3.5 h-3.5 text-cellar-gold" aria-hidden="true" />}
              </div>
              <div className="text-cellar-muted mt-1">
                {s.file ? (
                  <span className="text-cellar-gold tabular-nums">
                    {s.file.name} · {s.file.rows} lignes · {s.file.encoding}
                  </span>
                ) : (
                  s.desc
                )}
              </div>
            </div>
          ))}
        </div>

        {/* Mode selector + Import button */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-2 border-t border-cellar-border-soft">
          <div className="flex flex-wrap items-center gap-4 text-xs text-cellar-text">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="radio"
                name="import-mode"
                value="merge"
                checked={importMode === 'merge'}
                onChange={() => setImportMode('merge')}
                className="accent-[#8b2635] dark:accent-[#dfb976]"
              />
              <span>Fusionner / Mettre à jour</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="radio"
                name="import-mode"
                value="replace"
                checked={importMode === 'replace'}
                onChange={() => setImportMode('replace')}
                className="accent-[#8b2635] dark:accent-[#dfb976]"
              />
              <span>Remplacer la cave actuelle</span>
            </label>
          </div>

          <button
            type="button"
            disabled={!vinsFile && !cavesFile && !producteursFile}
            onClick={handleRunImport}
            className="min-h-[42px] px-6 rounded-full bg-cellar-bordeaux hover:bg-cellar-bordeaux-hover disabled:opacity-40 disabled:cursor-not-allowed text-sm font-medium text-[#fffaf5] transition-colors cursor-pointer whitespace-nowrap shadow-xs"
          >
            Lancer l’import PLOC
          </button>
        </div>

        {importError && (
          <div className="flex items-start gap-2 text-xs text-[#8b2635] dark:text-[#f29aa7] bg-rose-50 dark:bg-[#2a1518] border border-rose-200 dark:border-[#702a36] rounded-lg p-3">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{importError}</span>
          </div>
        )}

        {summary && (
          <div
            role="status"
            className="rounded-lg border border-cellar-gold/45 bg-cellar-elevated/65 p-4 space-y-2 text-sm"
          >
            <div className="font-medium text-cellar-gold">Récapitulatif de l’import ({summary.mode === 'replace' ? 'Remplacement' : 'Fusion'})</div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs tabular-nums">
              <div>
                <div className="text-cellar-muted">Zones créées</div>
                <div className="font-mono text-lg text-cellar-text">{summary.zonesCreated}</div>
              </div>
              <div>
                <div className="text-cellar-muted">Références</div>
                <div className="font-mono text-lg text-cellar-text">{summary.referencesImported}</div>
              </div>
              <div>
                <div className="text-cellar-muted">Bouteilles placées</div>
                <div className="font-mono text-lg text-cellar-text">{summary.bottlesPlaced}</div>
              </div>
              <div>
                <div className="text-cellar-muted">À placer</div>
                <div className="font-mono text-lg text-cellar-gold">{summary.bottlesUnplaced}</div>
              </div>
            </div>
            {summary.warnings.length > 0 && (
              <ul className="text-xs text-[#9a5b13] dark:text-[#f0b467] list-disc pl-4 space-y-0.5 pt-1">
                {summary.warnings.slice(0, 5).map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            )}
            <div className="pt-2 border-t border-cellar-border-soft flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-cellar-secondary">
                Complétez les informations manquantes et récupérez les vraies photos d’étiquettes.
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={photoBatchRunning || cellar.wines.length === 0}
                  onClick={() => onRunBatchPhotos(false)}
                  className="min-h-[36px] px-4 rounded-full bg-cellar-bordeaux hover:bg-cellar-bordeaux-hover disabled:opacity-45 text-[#fffaf5] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {photoBatchRunning ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <ImagePlus className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>Récupérer les vraies photos</span>
                </button>
                <button
                  type="button"
                  disabled={batchRunning || cellar.wines.length === 0}
                  onClick={() => onRunBatchEnrich(false)}
                  className="min-h-[36px] px-4 rounded-full bg-[#c9a86c] hover:bg-[#d8b87d] disabled:opacity-45 text-[#17130d] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {batchRunning ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>Compléter avec l’IA</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* 1b. AI Batch Completion & Encoding Repair */}
      <section className="rounded-2xl border border-[#b5893a]/30 dark:border-[#dfb976]/25 bg-cellar-surface p-6 space-y-4 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-serif text-2xl font-medium text-cellar-text flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-cellar-gold" aria-hidden="true" />
              Enrichissement IA de la cave
            </h2>
            <p className="text-xs text-cellar-secondary mt-1">
              {incompleteCount > 0
                ? `${incompleteCount} référence(s) sur ${cellar.wines.length} ont des informations manquantes. L’assistant complète appellations, cépages, degrés, apogées, températures, estimations et notes.`
                : `Les ${cellar.wines.length} références de votre cave sont complètes.`}
            </p>
            {geminiReady === false && (
              <p className="text-xs text-[#9a5b13] dark:text-[#f0b467] mt-1.5">
                L’enrichissement automatique est momentanément indisponible.
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => backfillInputRef.current?.click()}
              className="min-h-[38px] px-3.5 rounded-full border border-cellar-gold/40 bg-cellar-elevated hover:bg-cellar-hover text-xs text-cellar-gold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-cellar-gold" aria-hidden="true" />
              <span>Compléter mes fiches depuis un CSV</span>
            </button>
            <input
              ref={backfillInputRef}
              type="file"
              accept=".csv,text/csv"
              onChange={handleBackfillCsvPick}
              className="hidden"
            />
            <button
              type="button"
              onClick={onRepairEncoding}
              className="min-h-[38px] px-3.5 rounded-full border border-cellar-border bg-cellar-elevated/60 hover:bg-cellar-hover text-xs text-cellar-secondary hover:text-cellar-text inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Wand2 className="w-3.5 h-3.5 text-cellar-gold" aria-hidden="true" />
              <span>Réparer les accents</span>
            </button>
          </div>
        </div>

        <label className="flex items-center gap-2 text-xs text-cellar-secondary cursor-pointer select-none">
          <input
            type="checkbox"
            checked={backfillAsPurchasePrice}
            onChange={(e) => setBackfillAsPurchasePrice(e.target.checked)}
            className="accent-[#8b2635] dark:accent-[#dfb976] w-4 h-4 rounded"
          />
          <span>
            Lors de l’import CSV de rattrapage, importer la colonne « Estimation » comme prix d’achat
          </span>
        </label>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-3 border-t border-cellar-border-soft">
          <label className="flex items-center gap-2 text-xs text-cellar-text cursor-pointer select-none">
            <input
              type="checkbox"
              checked={!overwriteAi}
              onChange={(e) => setOverwriteAi(!e.target.checked)}
              className="accent-[#8b2635] dark:accent-[#dfb976] w-4 h-4 rounded"
            />
            <span>Conserver mes données existantes (remplir uniquement les champs vides)</span>
          </label>

          <div className="flex items-center gap-2">
            {batchRunning ? (
              <button
                type="button"
                onClick={onCancelBatchEnrich}
                className="min-h-[38px] px-4 rounded-full border border-cellar-border bg-cellar-elevated hover:bg-cellar-hover text-xs text-cellar-text cursor-pointer"
              >
                Arrêter ({batchProgress ? `${batchProgress.done}/${batchProgress.total}` : '…'})
              </button>
            ) : (
              <button
                type="button"
                disabled={cellar.wines.length === 0 || geminiReady === false}
                onClick={() => onRunBatchEnrich(overwriteAi)}
                className="min-h-[40px] px-5 rounded-full bg-[#c9a86c] hover:bg-[#d8b87d] disabled:opacity-40 disabled:cursor-not-allowed text-[#17130d] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shadow-xs"
              >
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {overwriteAi
                    ? `Ré-enrichir les ${cellar.wines.length} vins`
                    : incompleteCount > 0
                      ? `Compléter ${incompleteCount} vins avec l’IA`
                      : `Vérifier les ${cellar.wines.length} vins avec l’IA`}
                </span>
              </button>
            )}
          </div>
        </div>

        {batchRunning && batchProgress && (
          <div className="space-y-1.5 pt-1">
            <div className="h-2 rounded-full bg-cellar-elevated overflow-hidden">
              <div
                className="h-full rounded-full bg-[#b5893a] dark:bg-[#dfb976] transition-all duration-300"
                style={{
                  width: `${Math.round((batchProgress.done / Math.max(1, batchProgress.total)) * 100)}%`,
                }}
              />
            </div>
            <p className="text-[11px] font-mono tabular-nums text-cellar-gold">
              Analyse Gemini en cours : {batchProgress.done} / {batchProgress.total} références traitées…
            </p>
          </div>
        )}
      </section>

      {/* 1c. Real bottle & label photos fetcher */}
      <section className="rounded-2xl border border-cellar-border bg-cellar-surface p-6 space-y-4 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-serif text-2xl font-medium text-cellar-text flex items-center gap-2">
              <ImagePlus className="w-5 h-5 text-cellar-gold" aria-hidden="true" />
              Vraies photos & étiquettes
            </h2>
            <p className="text-xs text-cellar-secondary mt-1">
              {missingRealPhotosCount > 0
                ? `${missingRealPhotosCount} référence(s) sur ${cellar.wines.length} n’ont pas encore leur vraie photo de bouteille et d’étiquette. Chaque photo trouvée est téléchargée et enregistrée localement.`
                : `Les ${cellar.wines.length} références possèdent déjà une vraie photo d’étiquette locale.`}
            </p>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-3 border-t border-cellar-border-soft">
          <label className="flex items-center gap-2 text-xs text-cellar-text cursor-pointer select-none">
            <input
              type="checkbox"
              checked={!overwritePhotos}
              onChange={(e) => setOverwritePhotos(!e.target.checked)}
              className="accent-[#8b2635] dark:accent-[#dfb976] w-4 h-4 rounded"
            />
            <span>Conserver les vraies photos déjà présentes</span>
          </label>

          <div className="flex items-center gap-2">
            {photoBatchRunning ? (
              <button
                type="button"
                onClick={onCancelBatchPhotos}
                className="min-h-[38px] px-4 rounded-full border border-cellar-border bg-cellar-elevated hover:bg-cellar-hover text-xs text-cellar-text cursor-pointer"
              >
                Arrêter ({photoBatchProgress ? `${photoBatchProgress.done}/${photoBatchProgress.total}` : '…'})
              </button>
            ) : (
              <button
                type="button"
                disabled={cellar.wines.length === 0}
                onClick={() => onRunBatchPhotos(overwritePhotos)}
                className="min-h-[40px] px-5 rounded-full bg-cellar-bordeaux hover:bg-cellar-bordeaux-hover disabled:opacity-40 disabled:cursor-not-allowed text-[#fffaf5] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shadow-xs"
              >
                <ImagePlus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {overwritePhotos
                    ? `Récupérer toutes les photos (${cellar.wines.length})`
                    : missingRealPhotosCount > 0
                      ? `Récupérer ${missingRealPhotosCount} vraies photos`
                      : `Rechercher à nouveau (${cellar.wines.length})`}
                </span>
              </button>
            )}
          </div>
        </div>

        {photoBatchRunning && photoBatchProgress && (
          <div className="space-y-1.5 pt-1">
            <div className="h-2 rounded-full bg-cellar-elevated overflow-hidden">
              <div
                className="h-full rounded-full bg-[#b5893a] dark:bg-[#dfb976] transition-all duration-300"
                style={{
                  width: `${Math.round((photoBatchProgress.done / Math.max(1, photoBatchProgress.total)) * 100)}%`,
                }}
              />
            </div>
            <p className="text-[11px] font-mono tabular-nums text-cellar-gold">
              Téléchargement des vraies étiquettes : {photoBatchProgress.done} / {photoBatchProgress.total} bouteilles…
            </p>
          </div>
        )}

        {missingRealPhotosCount > 0 && (
          <div className="pt-2 border-t border-cellar-border-soft">
            <button
              type="button"
              onClick={() => setShowMissingPhotos((v) => !v)}
              className="text-xs text-cellar-gold hover:text-cellar-gold-soft inline-flex items-center gap-1.5 cursor-pointer"
            >
              {showMissingPhotos ? (
                <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>
                {showMissingPhotos
                  ? 'Masquer les références sans photo'
                  : `Voir et compléter les ${missingRealPhotosCount} référence(s) sans vraie photo`}
              </span>
            </button>

            {showMissingPhotos && (
              <div className="mt-3 max-h-72 overflow-y-auto divide-y divide-cellar-border-soft rounded-xl border border-cellar-border bg-cellar-elevated/45">
                {cellar.wines
                  .filter((w) => !hasRealBottlePhoto(w))
                  .map((w) => (
                    <div
                      key={w.idVin}
                      className="px-3.5 py-2.5 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-cellar-text truncate">
                          {w.nom}
                          {w.millesime ? ` · ${w.millesime}` : ''}
                        </p>
                        <p className="text-[11px] text-cellar-muted truncate">
                          {[w.producteur, w.appellation].filter(Boolean).join(' · ') || 'Sans producteur'}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => onOpenRealPhotoPicker(w)}
                          className="min-h-[38px] px-3 rounded-full border border-cellar-gold/40 bg-cellar-surface hover:bg-cellar-elevated text-[11px] text-cellar-gold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Search className="w-3 h-3" aria-hidden="true" />
                          <span>Chercher</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            uploadTargetRef.current = w;
                            singlePhotoInputRef.current?.click();
                          }}
                          className="min-h-[38px] px-3 rounded-full border border-cellar-border bg-cellar-surface hover:bg-cellar-hover text-[11px] text-cellar-secondary inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Camera className="w-3 h-3" aria-hidden="true" />
                          <span>Photo</span>
                        </button>
                      </div>
                    </div>
                  ))}
              </div>
            )}

            <input
              ref={singlePhotoInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                const target = uploadTargetRef.current;
                e.target.value = '';
                if (!file || !target) return;
                try {
                  const dataUrl = await readImageAsDataUrl(file, 960);
                  onUpdateWinePhoto(target, dataUrl, 'manual');
                } catch {
                  onNotify('Impossible de lire cette image.', 'error');
                }
              }}
            />
          </div>
        )}
      </section>

      {/* 2. Export & Backup */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="rounded-2xl border border-cellar-border bg-cellar-surface p-6 space-y-4 shadow-xs">
          <h2 className="font-serif text-2xl font-medium text-cellar-text">
            Export & Sauvegarde
          </h2>
          <p className="text-xs text-cellar-secondary">
            Téléchargez une sauvegarde intégrale au format JSON ou les 3 fichiers CSV compatibles PLOC.
          </p>
          <div className="flex flex-col gap-2.5">
            <button
              type="button"
              onClick={handleExportJson}
              className="min-h-[42px] px-4 rounded-lg border border-cellar-border bg-cellar-elevated/60 hover:border-cellar-gold/60 text-xs font-medium text-cellar-text inline-flex items-center justify-between cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <FileJson className="w-4 h-4 text-cellar-gold" aria-hidden="true" />
                Exporter sauvegarde complète (avec photos)
              </span>
              <Download className="w-3.5 h-3.5 text-cellar-muted" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={handleExportJsonLight}
              className="min-h-[42px] px-4 rounded-lg border border-cellar-border bg-cellar-elevated/60 hover:border-cellar-gold/60 text-xs font-medium text-cellar-secondary hover:text-cellar-text inline-flex items-center justify-between cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <FileJson className="w-4 h-4 text-cellar-muted" aria-hidden="true" />
                Exporter JSON léger (sans photos)
              </span>
              <Download className="w-3.5 h-3.5 text-cellar-muted" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={handleExportPlocCsv}
              className="min-h-[42px] px-4 rounded-lg border border-cellar-border bg-cellar-elevated/60 hover:border-cellar-gold/60 text-xs font-medium text-cellar-text inline-flex items-center justify-between cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-cellar-gold" aria-hidden="true" />
                Exporter CSV compatible PLOC (3 fichiers)
              </span>
              <Download className="w-3.5 h-3.5 text-cellar-muted" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => jsonInputRef.current?.click()}
              className="min-h-[42px] px-4 rounded-lg border border-cellar-border bg-cellar-elevated/40 hover:bg-cellar-hover text-xs font-medium text-cellar-secondary hover:text-cellar-text inline-flex items-center justify-between cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <Upload className="w-4 h-4" aria-hidden="true" />
                Restaurer une sauvegarde JSON
              </span>
            </button>
            <input
              ref={jsonInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleRestoreJson}
              className="hidden"
            />
          </div>
        </div>

        {/* 3. Data Reset */}
        <div className="rounded-2xl border border-cellar-border bg-cellar-surface p-6 space-y-4 flex flex-col justify-between shadow-xs">
          <div className="space-y-2">
            <h2 className="font-serif text-2xl font-medium text-cellar-text">
              Gestion des données locales
            </h2>
            <p className="text-xs text-cellar-secondary leading-relaxed">
              Vos vins, casiers, notes de dégustation et photos sont conservés localement sur cet appareil. Pensez à exporter une sauvegarde JSON avant toute réinitialisation.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 pt-2">
            <button
              type="button"
              onClick={onResetDemo}
              className="min-h-[40px] px-4 rounded-lg border border-cellar-border bg-cellar-elevated hover:bg-cellar-hover text-xs text-cellar-text inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5 text-cellar-gold" aria-hidden="true" />
              Charger la cave de démo
            </button>

            {!confirmClear ? (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="min-h-[40px] px-4 rounded-lg border border-rose-200 dark:border-[#42262b] bg-rose-50 dark:bg-[#1e1214] hover:bg-rose-100 dark:hover:bg-[#2c191c] text-xs text-[#8b2635] dark:text-[#f094a3] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                Vider la cave
              </button>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onClearAll();
                    setConfirmClear(false);
                  }}
                  className="min-h-[40px] px-4 rounded-lg bg-cellar-bordeaux hover:bg-cellar-bordeaux-hover text-xs font-medium text-[#fffaf5] cursor-pointer"
                >
                  Confirmer la suppression
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="min-h-[40px] px-3 text-xs text-cellar-muted hover:text-cellar-text cursor-pointer"
                >
                  Annuler
                </button>
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
