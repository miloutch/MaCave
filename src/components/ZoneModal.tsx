import { useState, useEffect } from 'react';
import { X, Trash2 } from 'lucide-react';
import type { CellarZone } from '../types/cellar';

interface ZoneModalProps {
  open: boolean;
  zone: CellarZone | null;
  canDelete: boolean;
  onClose: () => void;
  onSave: (zone: CellarZone, previousName?: string) => void;
  onDelete: (zoneId: string) => void;
}

export function ZoneModal({
  open,
  zone,
  canDelete,
  onClose,
  onSave,
  onDelete,
}: ZoneModalProps) {
  const [nom, setNom] = useState('');
  const [lignes, setLignes] = useState('5');
  const [colonnes, setColonnes] = useState('6');
  const [description, setDescription] = useState('');
  const [error, setError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError('');
    setConfirmDelete(false);
    if (zone) {
      setNom(zone.nom);
      setLignes(String(zone.lignes));
      setColonnes(String(zone.colonnes));
      setDescription(zone.description ?? '');
    } else {
      setNom('');
      setLignes('5');
      setColonnes('6');
      setDescription('');
    }
  }, [open, zone]);

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = nom.trim();
    if (!trimmed) {
      setError('Le nom du casier est obligatoire.');
      return;
    }
    const r = Math.max(1, Math.min(20, Math.round(Number(lignes) || 5)));
    const c = Math.max(1, Math.min(24, Math.round(Number(colonnes) || 6)));
    onSave(
      {
        id: zone?.id ?? `zone-${Date.now()}`,
        nom: trimmed,
        lignes: r,
        colonnes: c,
        description: description.trim() || undefined,
      },
      zone?.nom
    );
  };

  const inputCls =
    'w-full rounded-lg bg-[#0f0e0d] border border-[#322c28] focus:border-[#c8a56a] focus:outline-none px-3 py-2 text-sm text-[#f4efe8]';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={zone ? 'Modifier le casier' : 'Nouveau casier'}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-[#161412] border border-[#302a26] rounded-xl shadow-2xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-[#26211d] flex items-center justify-between">
          <h2 className="font-serif text-xl font-semibold text-[#f4efe8]">
            {zone ? 'Modifier le casier' : 'Nouveau casier'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="p-1.5 rounded-lg text-[#8a7e72] hover:text-[#f4efe8] hover:bg-[#24201d] cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {error && (
            <p className="text-xs text-[#f29aa7] bg-[#2a1518] border border-[#702a36] rounded px-3 py-2">
              {error}
            </p>
          )}
          <div>
            <label htmlFor="zm-nom" className="block text-xs text-[#bdb2a5] mb-1">
              Nom de la zone / casier *
            </label>
            <input
              id="zm-nom"
              type="text"
              value={nom}
              onChange={(e) => setNom(e.target.value)}
              placeholder="Ex : Casier gauche"
              className={inputCls}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="zm-lignes" className="block text-xs text-[#bdb2a5] mb-1">
                Lignes (1–20)
              </label>
              <input
                id="zm-lignes"
                type="number"
                min={1}
                max={20}
                value={lignes}
                onChange={(e) => setLignes(e.target.value)}
                className={`${inputCls} font-mono tabular-nums`}
              />
            </div>
            <div>
              <label htmlFor="zm-colonnes" className="block text-xs text-[#bdb2a5] mb-1">
                Colonnes (1–24)
              </label>
              <input
                id="zm-colonnes"
                type="number"
                min={1}
                max={24}
                value={colonnes}
                onChange={(e) => setColonnes(e.target.value)}
                className={`${inputCls} font-mono tabular-nums`}
              />
            </div>
          </div>
          <div>
            <label htmlFor="zm-desc" className="block text-xs text-[#bdb2a5] mb-1">
              Description (optionnel)
            </label>
            <input
              id="zm-desc"
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Ex : Bourgognes et grands crus"
              className={inputCls}
            />
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-[#26211d]">
            {zone && canDelete ? (
              !confirmDelete ? (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="flex items-center gap-1.5 text-xs text-[#c77d88] hover:text-[#f29aa7] cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Supprimer
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onDelete(zone.id)}
                  className="px-3 py-1.5 rounded bg-[#8a263a] hover:bg-[#a62e46] text-xs text-[#f4efe8] font-medium cursor-pointer"
                >
                  Confirmer suppression
                </button>
              )
            ) : (
              <span />
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-2 text-xs text-[#bdb2a5] hover:text-[#f4efe8] cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-[#7d2233] hover:bg-[#962a3e] text-xs font-medium text-[#f4efe8] cursor-pointer"
              >
                Enregistrer
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
