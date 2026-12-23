import { useState, useEffect, useRef } from 'react';
import { X, Sparkles, Camera, Loader2, Check, AlertCircle, Package, ImagePlus } from 'lucide-react';
import type {
  GeminiWineEnrichment,
  UnplacedBottle,
  Wine,
  WineColor,
} from '../types/cellar';
import { enrichWineWithGemini, readImageAsDataUrl } from '../utils/geminiClient';
import { parseFrenchNumber } from '../utils/plocParser';
import { WINE_COLORS } from '../utils/wineTheme';
import { WineBottleThumb } from './WineBottleThumb';
import { RealPhotoPickerModal } from './RealPhotoPickerModal';

import { findDuplicateWine } from '../utils/cellarActions';

interface WineFormModalProps {
  open: boolean;
  initialWine?: Wine | null;
  targetSlot?: { zoneName: string; ligne: number; colonne: number } | null;
  unplacedBottles: UnplacedBottle[];
  winesById: Map<string, Wine>;
  autoFocusGemini?: boolean;
  onClose: () => void;
  onSaveWine: (wine: Wine, targetSlot?: { zoneName: string; ligne: number; colonne: number } | null) => void;
  onPlaceUnplaced: (unplacedId: string, targetSlot: { zoneName: string; ligne: number; colonne: number }) => void;
  onIncrementExisting?: (existingWine: Wine, addCount: number, targetSlot?: { zoneName: string; ligne: number; colonne: number } | null) => void;
}

interface FormState {
  nom: string;
  producteur: string;
  cuvee: string;
  millesime: string;
  couleur: WineColor;
  stock: string;
  pays: string;
  region: string;
  appellation: string;
  cepages: string;
  formatBouteille: string;
  classement: string;
  degreAlcool: string;
  apogee: string;
  tempService: string;
  estimation: string;
  prixAchat: string;
  note: string;
  tags: string;
  commentaires: string;
  photoUrl: string;
  photoSource?: 'manual' | 'web' | 'studio';
  photoSourceDomain?: string;
}

const EMPTY_FORM: FormState = {
  nom: '',
  producteur: '',
  cuvee: '',
  millesime: '',
  couleur: 'Rouge',
  stock: '1',
  pays: 'France',
  region: '',
  appellation: '',
  cepages: '',
  formatBouteille: '75 cl',
  classement: '',
  degreAlcool: '',
  apogee: '',
  tempService: '',
  estimation: '',
  prixAchat: '',
  note: '',
  tags: '',
  commentaires: '',
  photoUrl: '',
  photoSource: undefined,
  photoSourceDomain: undefined,
};

function wineToForm(w: Wine): FormState {
  return {
    nom: w.nom,
    producteur: w.producteur,
    cuvee: w.cuvee,
    millesime: w.millesime ? String(w.millesime) : '',
    couleur: w.couleur,
    stock: String(w.stock),
    pays: w.pays,
    region: w.region,
    appellation: w.appellation,
    cepages: w.cepages,
    formatBouteille: w.formatBouteille || '75 cl',
    classement: w.classement,
    degreAlcool: w.degreAlcool !== null ? String(w.degreAlcool).replace('.', ',') : '',
    apogee: w.apogee,
    tempService: w.tempService,
    estimation: w.estimation !== null ? String(w.estimation).replace('.', ',') : '',
    prixAchat: w.prixAchat !== null && w.prixAchat !== undefined ? String(w.prixAchat).replace('.', ',') : '',
    note: w.note !== null ? String(w.note).replace('.', ',') : '',
    tags: w.tags,
    commentaires: w.commentaires,
    photoUrl: w.photoUrl || '',
    photoSource: w.photoSource,
    photoSourceDomain: w.photoSourceDomain,
  };
}

export function WineFormModal({
  open,
  initialWine,
  targetSlot,
  unplacedBottles,
  winesById,
  autoFocusGemini,
  onClose,
  onSaveWine,
  onPlaceUnplaced,
  onIncrementExisting,
}: WineFormModalProps) {
  const isEditing = Boolean(initialWine);
  const canPickUnplaced = Boolean(targetSlot && !isEditing && unplacedBottles.length > 0);

  const [mode, setMode] = useState<'form' | 'unplaced'>('form');
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [formError, setFormError] = useState('');

  // Gemini enrichment state
  const [showGemini, setShowGemini] = useState(false);
  const [aiQuery, setAiQuery] = useState('');
  const [aiImageUrl, setAiImageUrl] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState('');
  const [aiPreview, setAiPreview] = useState<GeminiWineEnrichment | null>(null);
  const [aiApplied, setAiApplied] = useState(false);
  const [photoPickerOpen, setPhotoPickerOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const photoFileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setFormError('');
    setAiError('');
    setAiPreview(null);
    setAiImageUrl('');
    setAiApplied(Boolean(initialWine?.aiEnriched));
    if (initialWine) {
      setForm(wineToForm(initialWine));
      setAiQuery([initialWine.producteur, initialWine.nom, initialWine.millesime].filter(Boolean).join(' '));
      setMode('form');
      setShowGemini(Boolean(autoFocusGemini));
    } else {
      setForm(EMPTY_FORM);
      setAiQuery('');
      setMode(canPickUnplaced ? 'unplaced' : 'form');
      setShowGemini(Boolean(autoFocusGemini));
    }
  }, [open, initialWine, autoFocusGemini, canPickUnplaced]);

  if (!open) return null;

  const handleField = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const handleImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await readImageAsDataUrl(file);
      setAiImageUrl(dataUrl);
      setAiError('');
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Erreur lecture image');
    }
  };

  const handleBottlePhotoPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await readImageAsDataUrl(file);
      setForm((prev) => ({
        ...prev,
        photoUrl: dataUrl,
        photoSource: 'manual',
        photoSourceDomain: undefined,
      }));
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Impossible de charger la photo.');
    }
    e.target.value = '';
  };

  const handleRunGemini = async () => {
    setAiLoading(true);
    setAiError('');
    setAiPreview(null);
    try {
      const res = await enrichWineWithGemini({
        query: aiQuery || [form.producteur, form.nom, form.millesime].filter(Boolean).join(' '),
        imageDataUrl: aiImageUrl || undefined,
        existingWine: isEditing ? initialWine ?? undefined : undefined,
      });
      setAiPreview(res);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Erreur Gemini.');
    } finally {
      setAiLoading(false);
    }
  };

  const handleApplyAiPreview = () => {
    if (!aiPreview) return;
    setForm((prev) => ({
      ...prev,
      producteur: aiPreview.producer || prev.producteur,
      cuvee: aiPreview.cuvee || prev.cuvee,
      nom: prev.nom || [aiPreview.producer, aiPreview.cuvee].filter(Boolean).join(' '),
      appellation: aiPreview.appellation || prev.appellation,
      region: aiPreview.region || prev.region,
      pays: aiPreview.country || prev.pays,
      couleur: aiPreview.color || prev.couleur,
      millesime: aiPreview.vintage ? String(aiPreview.vintage) : prev.millesime,
      cepages: aiPreview.grapes || prev.cepages,
      degreAlcool: aiPreview.alcohol || prev.degreAlcool,
      apogee: aiPreview.drink_window || prev.apogee,
      tempService: aiPreview.serving_temp || prev.tempService,
      commentaires: prev.commentaires || aiPreview.style_notes,
    }));
    setAiApplied(true);
    setShowGemini(false);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.nom.trim()) {
      setFormError('Le nom du vin est obligatoire.');
      return;
    }
    const stockNum = Math.max(0, Math.round(parseFrenchNumber(form.stock) ?? 1));
    const millesimeNum = form.millesime.trim() ? Math.round(parseFrenchNumber(form.millesime) ?? 0) || null : null;

    const wine: Wine = {
      idVin: initialWine?.idVin || `VIN-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      idContact: initialWine?.idContact || '',
      nom: form.nom.trim(),
      millesime: millesimeNum,
      couleur: form.couleur,
      stock: stockNum,
      stockEnCave: initialWine?.stockEnCave ?? (targetSlot ? 1 : 0),
      producteur: form.producteur.trim(),
      pays: form.pays.trim(),
      region: form.region.trim(),
      appellation: form.appellation.trim(),
      cepages: form.cepages.trim(),
      formatBouteille: form.formatBouteille.trim() || '75 cl',
      classement: form.classement.trim(),
      cuvee: form.cuvee.trim(),
      degreAlcool: parseFrenchNumber(form.degreAlcool),
      reference: initialWine?.reference || '',
      tags: form.tags.trim(),
      apogee: form.apogee.trim(),
      tempService: form.tempService.trim(),
      estimation: parseFrenchNumber(form.estimation),
      prixAchat: parseFrenchNumber(form.prixAchat),
      note: parseFrenchNumber(form.note),
      commentaires: form.commentaires.trim(),
      idDocument: initialWine?.idDocument || '',
      idDocumentCouverture: initialWine?.idDocumentCouverture || '',
      aiEnriched: aiApplied || initialWine?.aiEnriched,
      aiDecantingAdvice: aiPreview?.decanting_advice ?? initialWine?.aiDecantingAdvice,
      aiStyleNotes: aiPreview?.style_notes ?? initialWine?.aiStyleNotes,
      aiFoodPairings: aiPreview?.food_pairings ?? initialWine?.aiFoodPairings,
      aiEstimationNote: aiPreview?.estimation_note ?? initialWine?.aiEstimationNote,
      photoUrl: form.photoUrl || undefined,
      photoSource: form.photoUrl ? form.photoSource ?? 'manual' : undefined,
      photoSourceDomain: form.photoUrl ? form.photoSourceDomain : undefined,
    };

    onSaveWine(wine, isEditing ? null : targetSlot);
  };

  const parsedStockInput = Math.max(0, Math.round(parseFrenchNumber(form.stock) ?? 1));
  const parsedVintageInput = form.millesime.trim()
    ? Math.round(parseFrenchNumber(form.millesime) ?? 0) || null
    : null;
  const duplicateMatch = !isEditing
    ? findDuplicateWine(Array.from(winesById.values()), {
        idVin: '',
        nom: form.nom,
        millesime: parsedVintageInput,
        couleur: form.couleur,
        formatBouteille: form.formatBouteille || '75 cl',
      })
    : null;
  const isStockBelowPlaced = Boolean(
    isEditing && initialWine && initialWine.stockEnCave > 0 && parsedStockInput < initialWine.stockEnCave
  );

  const previewWineObj = {
    couleur: form.couleur,
    region: form.region,
    appellation: form.appellation,
    cepages: form.cepages,
    nom: form.nom,
    photoUrl: form.photoUrl || undefined,
    photoSource: form.photoSource,
  };

  const inputCls =
    'w-full min-h-[42px] rounded-xl bg-cellar-input border border-cellar-border focus:border-cellar-gold focus:outline-none px-3.5 py-2 text-sm text-cellar-text placeholder:text-cellar-muted transition-colors';
  const labelCls = 'block text-xs text-cellar-secondary mb-1';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-0 md:p-4 bg-black/80 backdrop-blur-[3px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={isEditing ? 'Modifier le vin' : 'Ajouter un vin'}
        onClick={(e) => e.stopPropagation()}
        className="w-full h-full md:h-auto md:max-h-[90vh] md:max-w-2xl bg-cellar-surface md:border md:border-cellar-border md:rounded-2xl flex flex-col shadow-2xl overflow-hidden"
      >
        {/* Header */}
        <div className="px-5 md:px-6 py-4 border-b border-cellar-border-soft flex items-center justify-between gap-4 shrink-0">
          <div>
            <h2 className="font-serif text-2xl font-semibold text-cellar-text">
              {isEditing ? 'Modifier la référence' : 'Ajouter un vin'}
            </h2>
            {targetSlot && !isEditing && (
              <p className="text-xs font-mono tabular-nums text-cellar-gold mt-0.5">
                Emplacement : {targetSlot.zoneName} · L{targetSlot.ligne} C{targetSlot.colonne}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer la fenêtre"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-cellar-muted hover:text-cellar-text hover:bg-cellar-hover transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        {/* Optional tab switcher when clicking an empty slot with unplaced bottles available */}
        {canPickUnplaced && (
          <div className="px-5 md:px-6 pt-3 flex gap-2 border-b border-cellar-border-soft shrink-0">
            <button
              type="button"
              onClick={() => setMode('unplaced')}
              className={`pb-2.5 px-1 text-sm font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                mode === 'unplaced'
                  ? 'border-cellar-gold text-cellar-text'
                  : 'border-transparent text-cellar-muted hover:text-cellar-secondary'
              }`}
            >
              À placer ({unplacedBottles.length})
            </button>
            <button
              type="button"
              onClick={() => setMode('form')}
              className={`pb-2.5 px-1 text-sm font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                mode === 'form'
                  ? 'border-cellar-gold text-cellar-text'
                  : 'border-transparent text-cellar-muted hover:text-cellar-secondary'
              }`}
            >
              Nouveau vin
            </button>
          </div>
        )}

        {/* Body */}
        {mode === 'unplaced' && targetSlot ? (
          <div className="flex-1 overflow-y-auto p-5 md:p-6 space-y-2">
            <p className="text-xs text-cellar-secondary mb-3">
              Cliquez sur une bouteille en attente pour la placer directement en{' '}
              <span className="font-mono text-cellar-gold">
                {targetSlot.zoneName} · L{targetSlot.ligne} C{targetSlot.colonne}
              </span>
              .
            </p>
            {unplacedBottles.map((item) => {
              const w = winesById.get(item.idVin);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onPlaceUnplaced(item.id, targetSlot)}
                  className="w-full flex items-center justify-between gap-3 px-4 py-3 rounded-lg bg-cellar-elevated hover:bg-cellar-hover border border-cellar-border hover:border-cellar-gold text-left transition-colors cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-cellar-text truncate">
                      {item.nomDuVin}
                    </div>
                    <div className="text-xs text-cellar-secondary mt-0.5">
                      {w?.couleur ?? 'Rouge'} · {w?.appellation || w?.region || 'Cave'}
                      {item.millesime ? ` · ${item.millesime}` : ''}
                    </div>
                  </div>
                  <span className="shrink-0 flex items-center gap-1 text-xs text-cellar-gold font-medium">
                    <Package className="w-3.5 h-3.5" aria-hidden="true" />
                    Placer
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="flex-1 flex flex-col overflow-hidden">
            <div className="flex-1 overflow-y-auto px-5 md:px-6 py-5 space-y-5">
              {/* Bottle photo row */}
              <div className="flex items-center gap-4 p-3.5 rounded-xl bg-cellar-elevated/70 border border-cellar-border">
                <WineBottleThumb wine={previewWineObj} size="sm" />
                <div className="flex-1 min-w-0 space-y-1">
                  <div className="text-xs font-medium text-cellar-text">
                    Photo de la bouteille
                  </div>
                  <p className="text-[11px] text-cellar-muted">
                    {form.photoUrl
                      ? form.photoSource === 'web' && form.photoSourceDomain
                        ? `Vraie étiquette enregistrée localement (${form.photoSourceDomain}).`
                        : 'Photo enregistrée localement dans votre navigateur.'
                      : 'Aucune vraie photo d’étiquette — recherchez-la ou importez-la.'}
                  </p>
                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    <button
                      type="button"
                      disabled={!form.nom.trim() && !form.producteur.trim()}
                      onClick={() => setPhotoPickerOpen(true)}
                      className="text-xs font-medium text-cellar-gold hover:text-cellar-text disabled:opacity-40 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <ImagePlus className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Chercher la vraie étiquette</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => photoFileInputRef.current?.click()}
                      className="text-xs text-cellar-secondary hover:text-cellar-text inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{form.photoUrl ? 'Importer fichier' : 'Importer'}</span>
                    </button>
                    {form.photoUrl && (
                      <button
                        type="button"
                        onClick={() =>
                          setForm((prev) => ({
                            ...prev,
                            photoUrl: '',
                            photoSource: undefined,
                            photoSourceDomain: undefined,
                          }))
                        }
                        className="text-xs text-[#a32037] dark:text-[#c77d88] hover:underline cursor-pointer"
                      >
                        Retirer
                      </button>
                    )}
                    <input
                      ref={photoFileInputRef}
                      type="file"
                      accept="image/*"
                      onChange={handleBottlePhotoPick}
                      className="hidden"
                    />
                  </div>
                </div>
              </div>

              {/* Gemini assistant toggle panel */}
              <div className="rounded-xl border border-cellar-gold/30 bg-cellar-elevated/70 p-4 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-sm font-medium text-cellar-gold-soft">
                    <Sparkles className="w-4 h-4 shrink-0 text-cellar-gold" aria-hidden="true" />
                    <span>Rechercher / Compléter avec Gemini</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowGemini((s) => !s)}
                    className="text-xs text-cellar-gold hover:text-cellar-text underline cursor-pointer whitespace-nowrap"
                  >
                    {showGemini ? 'Masquer' : 'Ouvrir'}
                  </button>
                </div>

                {showGemini && (
                  <div className="space-y-3 pt-1">
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={aiQuery}
                        onChange={(e) => setAiQuery(e.target.value)}
                        placeholder="Ex : Château Lynch-Bages 2018 Pauillac"
                        aria-label="Recherche de vin pour Gemini"
                        className={inputCls}
                      />
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="min-h-[38px] px-3 flex items-center justify-center gap-1.5 rounded-lg border border-cellar-border bg-cellar-surface hover:bg-cellar-hover text-xs text-cellar-text whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Camera className="w-3.5 h-3.5 text-cellar-gold" aria-hidden="true" />
                        <span>{aiImageUrl ? 'Changer photo' : 'Photo étiquette'}</span>
                      </button>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/*"
                        capture="environment"
                        onChange={handleImagePick}
                        className="hidden"
                      />
                    </div>

                    {aiImageUrl && (
                      <div className="flex items-center gap-3 text-xs text-cellar-secondary">
                        <img
                          src={aiImageUrl}
                          alt="Aperçu de l’étiquette"
                          className="w-12 h-12 rounded object-cover border border-cellar-border"
                        />
                        <span>Photo d’étiquette prête pour l’analyse.</span>
                        <button
                          type="button"
                          onClick={() => setAiImageUrl('')}
                          className="text-[#a32037] dark:text-[#c77d88] hover:underline ml-auto cursor-pointer"
                        >
                          Retirer
                        </button>
                      </div>
                    )}

                    <button
                      type="button"
                      disabled={aiLoading}
                      onClick={handleRunGemini}
                      className="min-h-[38px] px-4 rounded-lg bg-[#c9a86c] hover:bg-[#d8b87d] disabled:opacity-50 text-[#17130d] text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer"
                    >
                      {aiLoading ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      <span>{aiLoading ? 'Analyse en cours…' : 'Générer la fiche'}</span>
                    </button>

                    {aiError && (
                      <div className="flex items-start gap-2 text-xs text-[#a32037] dark:text-[#f094a3] bg-rose-50 dark:bg-[#2a1518] border border-rose-200 dark:border-[#702a36] rounded-lg px-3 py-2">
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                        <span>{aiError}</span>
                      </div>
                    )}

                    {aiPreview && (
                      <div className="rounded-lg border border-cellar-border bg-cellar-surface p-3.5 space-y-2 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-cellar-gold font-medium">
                            Estimation IA — à vérifier avant d’enregistrer
                          </span>
                          <button
                            type="button"
                            onClick={handleApplyAiPreview}
                            className="px-3 py-1.5 rounded bg-cellar-bordeaux hover:bg-cellar-bordeaux-hover text-[#fffaf5] font-medium flex items-center gap-1 cursor-pointer whitespace-nowrap"
                          >
                            <Check className="w-3.5 h-3.5" aria-hidden="true" />
                            Appliquer au formulaire
                          </button>
                        </div>
                        <div className="grid grid-cols-2 gap-2 text-cellar-secondary">
                          <div><strong className="text-cellar-text">Producteur :</strong> {aiPreview.producer}</div>
                          <div><strong className="text-cellar-text">Cuvée :</strong> {aiPreview.cuvee}</div>
                          <div><strong className="text-cellar-text">Appellation :</strong> {aiPreview.appellation}</div>
                          <div><strong className="text-cellar-text">Région :</strong> {aiPreview.region}</div>
                          <div><strong className="text-cellar-text">Couleur / Mill. :</strong> {aiPreview.color} {aiPreview.vintage ?? ''}</div>
                          <div><strong className="text-cellar-text">Apogée :</strong> {aiPreview.drink_window}</div>
                          <div className="col-span-2"><strong className="text-cellar-text">Cépages :</strong> {aiPreview.grapes}</div>
                          <div className="col-span-2"><strong className="text-cellar-text">Style :</strong> {aiPreview.style_notes}</div>
                        </div>
                        {aiPreview.estimation_note && (
                          <p className="text-cellar-muted italic">{aiPreview.estimation_note}</p>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {formError && (
                <div className="text-xs text-[#a32037] dark:text-[#f094a3] bg-rose-50 dark:bg-[#2a1518] border border-rose-200 dark:border-[#702a36] rounded-lg px-3 py-2">
                  {formError}
                </div>
              )}

              {/* Primary fields */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label htmlFor="wf-nom" className={labelCls}>Nom du vin *</label>
                  <input
                    id="wf-nom"
                    type="text"
                    required
                    value={form.nom}
                    onChange={(e) => handleField('nom', e.target.value)}
                    placeholder="Ex : Château Rauzan-Ségla"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label htmlFor="wf-producteur" className={labelCls}>Producteur / Domaine</label>
                  <input
                    id="wf-producteur"
                    type="text"
                    value={form.producteur}
                    onChange={(e) => handleField('producteur', e.target.value)}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label htmlFor="wf-cuvee" className={labelCls}>Cuvée</label>
                  <input
                    id="wf-cuvee"
                    type="text"
                    value={form.cuvee}
                    onChange={(e) => handleField('cuvee', e.target.value)}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label htmlFor="wf-couleur" className={labelCls}>Couleur</label>
                  <select
                    id="wf-couleur"
                    value={form.couleur}
                    onChange={(e) => handleField('couleur', e.target.value as WineColor)}
                    className={inputCls}
                  >
                    {WINE_COLORS.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="wf-millesime" className={labelCls}>Millésime</label>
                    <input
                      id="wf-millesime"
                      type="number"
                      min={1900}
                      max={2035}
                      value={form.millesime}
                      onChange={(e) => handleField('millesime', e.target.value)}
                      placeholder="2018"
                      className={`${inputCls} font-mono tabular-nums`}
                    />
                  </div>
                  <div>
                    <label htmlFor="wf-stock" className={labelCls}>Stock total</label>
                    <input
                      id="wf-stock"
                      type="number"
                      min={0}
                      value={form.stock}
                      onChange={(e) => handleField('stock', e.target.value)}
                      className={`${inputCls} font-mono tabular-nums`}
                    />
                  </div>
                </div>
                {isStockBelowPlaced && initialWine && (
                  <div className="sm:col-span-2 rounded-xl border border-amber-300 dark:border-[#f0b260]/45 bg-amber-50 dark:bg-[#22190f] px-3.5 py-2.5 text-xs text-[#755419] dark:text-[#f0cfa0] flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 text-[#b37417] dark:text-[#f0b260] mt-0.5" aria-hidden="true" />
                    <span>
                      {initialWine.stockEnCave} bouteille(s) sont actuellement placées dans vos casiers. À l’enregistrement, vous pourrez choisir quels emplacements libérer.
                    </span>
                  </div>
                )}
                {duplicateMatch && onIncrementExisting && (
                  <div className="sm:col-span-2 rounded-xl border border-amber-300 dark:border-[#c9a86c]/45 bg-amber-50/75 dark:bg-[#1e1812] px-3.5 py-2.5 text-xs text-cellar-text flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="text-cellar-gold font-medium">Déjà en cave : </span>
                      <span>
                        {duplicateMatch.nom} {duplicateMatch.millesime ?? 'NM'} (stock actuel : {duplicateMatch.stock})
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onIncrementExisting(duplicateMatch, Math.max(1, parsedStockInput), targetSlot)}
                      className="min-h-[34px] px-3.5 rounded-full bg-[#c9a86c] hover:bg-[#d8b87d] text-[#17130d] font-semibold whitespace-nowrap cursor-pointer"
                    >
                      Ajouter +{Math.max(1, parsedStockInput)} à cette fiche
                    </button>
                  </div>
                )}
                <div>
                  <label htmlFor="wf-appellation" className={labelCls}>Appellation</label>
                  <input
                    id="wf-appellation"
                    type="text"
                    value={form.appellation}
                    onChange={(e) => handleField('appellation', e.target.value)}
                    placeholder="Margaux"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label htmlFor="wf-region" className={labelCls}>Région</label>
                  <input
                    id="wf-region"
                    type="text"
                    value={form.region}
                    onChange={(e) => handleField('region', e.target.value)}
                    placeholder="Bordeaux"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label htmlFor="wf-cepages" className={labelCls}>Cépages</label>
                  <input
                    id="wf-cepages"
                    type="text"
                    value={form.cepages}
                    onChange={(e) => handleField('cepages', e.target.value)}
                    placeholder="Cabernet Sauvignon, Merlot"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label htmlFor="wf-pays" className={labelCls}>Pays</label>
                  <input
                    id="wf-pays"
                    type="text"
                    value={form.pays}
                    onChange={(e) => handleField('pays', e.target.value)}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label htmlFor="wf-apogee" className={labelCls}>Apogée</label>
                  <input
                    id="wf-apogee"
                    type="text"
                    value={form.apogee}
                    onChange={(e) => handleField('apogee', e.target.value)}
                    placeholder="2025 - 2034"
                    className={`${inputCls} font-mono tabular-nums`}
                  />
                </div>
                <div>
                  <label htmlFor="wf-temp" className={labelCls}>T° de service</label>
                  <input
                    id="wf-temp"
                    type="text"
                    value={form.tempService}
                    onChange={(e) => handleField('tempService', e.target.value)}
                    placeholder="16-17°C"
                    className={inputCls}
                  />
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:col-span-2">
                  <div>
                    <label htmlFor="wf-alcool" className={labelCls}>Alcool (%)</label>
                    <input
                      id="wf-alcool"
                      type="text"
                      value={form.degreAlcool}
                      onChange={(e) => handleField('degreAlcool', e.target.value)}
                      placeholder="13,5"
                      className={`${inputCls} font-mono tabular-nums`}
                    />
                  </div>
                  <div>
                    <label htmlFor="wf-prix-achat" className={labelCls}>Prix d’achat (€)</label>
                    <input
                      id="wf-prix-achat"
                      type="text"
                      value={form.prixAchat}
                      onChange={(e) => handleField('prixAchat', e.target.value)}
                      placeholder="32"
                      className={`${inputCls} font-mono tabular-nums`}
                    />
                  </div>
                  <div>
                    <label htmlFor="wf-estimation" className={labelCls}>Estimation (€)</label>
                    <input
                      id="wf-estimation"
                      type="text"
                      value={form.estimation}
                      onChange={(e) => handleField('estimation', e.target.value)}
                      placeholder="45"
                      className={`${inputCls} font-mono tabular-nums`}
                    />
                  </div>
                  <div>
                    <label htmlFor="wf-note" className={labelCls}>Note (/20)</label>
                    <input
                      id="wf-note"
                      type="text"
                      value={form.note}
                      onChange={(e) => handleField('note', e.target.value)}
                      placeholder="17"
                      className={`${inputCls} font-mono tabular-nums`}
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="wf-format" className={labelCls}>Format</label>
                  <input
                    id="wf-format"
                    type="text"
                    value={form.formatBouteille}
                    onChange={(e) => handleField('formatBouteille', e.target.value)}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label htmlFor="wf-tags" className={labelCls}>Tags</label>
                  <input
                    id="wf-tags"
                    type="text"
                    value={form.tags}
                    onChange={(e) => handleField('tags', e.target.value)}
                    placeholder="garde, gibier"
                    className={inputCls}
                  />
                </div>
                <div className="sm:col-span-2">
                  <label htmlFor="wf-commentaires" className={labelCls}>Commentaires</label>
                  <textarea
                    id="wf-commentaires"
                    rows={3}
                    value={form.commentaires}
                    onChange={(e) => handleField('commentaires', e.target.value)}
                    className={inputCls}
                  />
                </div>
              </div>
            </div>

            {/* Footer */}
            <div className="px-5 md:px-6 py-4 border-t border-cellar-border-soft bg-cellar-elevated/60 flex items-center justify-end gap-3 shrink-0">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[40px] px-4 rounded-full text-sm text-cellar-secondary hover:text-cellar-text transition-colors cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="submit"
                className="min-h-[40px] px-6 rounded-full bg-cellar-bordeaux hover:bg-cellar-bordeaux-hover text-sm font-medium text-[#fffaf5] transition-colors cursor-pointer"
              >
                {isEditing ? 'Enregistrer' : 'Ajouter à la cave'}
              </button>
            </div>
          </form>
        )}
      </div>

      <RealPhotoPickerModal
        open={photoPickerOpen}
        wine={{
          nom: form.nom,
          producteur: form.producteur,
          millesime: form.millesime ? Number(form.millesime) || null : null,
          appellation: form.appellation,
          region: form.region,
          couleur: form.couleur,
        }}
        onClose={() => setPhotoPickerOpen(false)}
        onSelectPhoto={(dataUrl, domain) => {
          setForm((prev) => ({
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
