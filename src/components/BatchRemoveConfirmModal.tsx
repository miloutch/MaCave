import { useState, useEffect } from 'react';
import { X, Trash2, Wine as WineIcon } from 'lucide-react';
import type { CellarSlot, Wine } from '../types/cellar';
import type { MultiRemoveMode } from '../utils/multiSlotActions';

interface BatchRemoveConfirmModalProps {
  open: boolean;
  selectedSlots: CellarSlot[];
  winesById: Map<string, Wine>;
  onClose: () => void;
  onConfirm: (mode: MultiRemoveMode) => void;
}

export function BatchRemoveConfirmModal({
  open,
  selectedSlots,
  winesById,
  onClose,
  onConfirm,
}: BatchRemoveConfirmModalProps) {
  const [mode, setMode] = useState<MultiRemoveMode>('consumed');

  useEffect(() => {
    if (open) {
      setMode('consumed');
    }
  }, [open]);

  if (!open || selectedSlots.length === 0) return null;

  const count = selectedSlots.length;
  const distinctZones = new Set(selectedSlots.map((s) => s.zoneName)).size;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="batch-remove-title"
    >
      <div className="w-full sm:max-w-lg max-h-[88dvh] bg-cellar-surface border-t sm:border border-cellar-border rounded-t-3xl sm:rounded-3xl flex flex-col overflow-hidden text-cellar-text shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-cellar-border-soft">
          <div className="min-w-0">
            <h2
              id="batch-remove-title"
              className="font-serif text-2xl font-medium text-cellar-text leading-tight"
            >
              Retirer {count} bouteille{count > 1 ? 's' : ''}
            </h2>
            <p className="text-xs text-cellar-muted mt-0.5 tabular-nums">
              {distinctZones > 1
                ? `Sélection répartie sur ${distinctZones} casiers`
                : selectedSlots[0]?.zoneName}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="min-h-[40px] min-w-[40px] rounded-full hover:bg-cellar-elevated text-cellar-muted hover:text-cellar-text inline-flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {/* Selected list */}
          <div className="divide-y divide-cellar-border-soft rounded-2xl border border-cellar-border bg-cellar-bg/50 max-h-56 overflow-y-auto">
            {selectedSlots.map((slot) => {
              const wine = winesById.get(slot.idVin);
              return (
                <div
                  key={`${slot.zoneName}::${slot.ligne}::${slot.colonne}`}
                  className="px-3.5 py-2.5 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-cellar-text truncate">
                      {wine?.nom ?? slot.nomDuVin}
                    </p>
                    <p className="text-xs text-cellar-muted truncate tabular-nums">
                      {[
                        wine?.millesime ?? slot.millesime ?? 'NM',
                        wine?.couleur,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>
                  <span className="font-mono text-[11px] text-cellar-gold shrink-0 tabular-nums">
                    {distinctZones > 1 ? `${slot.zoneName} · ` : ''}L{slot.ligne} C{slot.colonne}
                  </span>
                </div>
              );
            })}
          </div>

          {/* Mode choice */}
          <div className="space-y-2" role="radiogroup" aria-label="Type de retrait">
            <button
              type="button"
              role="radio"
              aria-checked={mode === 'consumed'}
              onClick={() => setMode('consumed')}
              className={`w-full text-left px-3.5 py-3 rounded-xl border transition-colors flex items-start gap-3 cursor-pointer ${
                mode === 'consumed'
                  ? 'border-cellar-gold bg-cellar-gold/10'
                  : 'border-cellar-border bg-cellar-elevated/40 hover:border-cellar-gold/45'
              }`}
            >
              <WineIcon
                className={`w-4 h-4 mt-0.5 shrink-0 ${
                  mode === 'consumed' ? 'text-cellar-gold' : 'text-cellar-muted'
                }`}
                aria-hidden="true"
              />
              <div className="min-w-0">
                <p className="text-sm font-medium text-cellar-text">
                  Marquer comme dégustées
                </p>
                <p className="text-xs text-cellar-muted">
                  Déduit du stock et conserve une trace dans l’historique de dégustation.
                </p>
              </div>
            </button>

            <button
              type="button"
              role="radio"
              aria-checked={mode === 'delete'}
              onClick={() => setMode('delete')}
              className={`w-full text-left px-3.5 py-3 rounded-xl border transition-colors flex items-start gap-3 cursor-pointer ${
                mode === 'delete'
                  ? 'border-cellar-bordeaux bg-cellar-bordeaux/10'
                  : 'border-cellar-border bg-cellar-elevated/40 hover:border-cellar-bordeaux/45'
              }`}
            >
              <Trash2
                className={`w-4 h-4 mt-0.5 shrink-0 ${
                  mode === 'delete' ? 'text-cellar-bordeaux-hover' : 'text-cellar-muted'
                }`}
                aria-hidden="true"
              />
              <div className="min-w-0">
                <p className="text-sm font-medium text-cellar-text">
                  Supprimer définitivement (erreur de saisie)
                </p>
                <p className="text-xs text-cellar-muted">
                  Retire ces bouteilles du casier et du stock sans les ajouter à l’historique.
                </p>
              </div>
            </button>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] border-t border-cellar-border-soft flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-4 rounded-full border border-cellar-border bg-cellar-elevated text-xs font-medium text-cellar-secondary hover:text-cellar-text cursor-pointer"
          >
            Annuler
          </button>
          <button
            type="button"
            onClick={() => onConfirm(mode)}
            data-testid="batch-remove-confirm"
            className={`min-h-[44px] px-5 rounded-full text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
              mode === 'consumed'
                ? 'bg-cellar-gold hover:opacity-90 text-[#14110e]'
                : 'bg-cellar-bordeaux hover:bg-cellar-bordeaux-hover text-[#fffaf5]'
            }`}
          >
            {mode === 'consumed' ? (
              <WineIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>
              {mode === 'consumed'
                ? `Marquer ${count} dégustée${count > 1 ? 's' : ''}`
                : `Supprimer (${count})`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
