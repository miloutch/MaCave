import { Check, AlertCircle, Info, X } from 'lucide-react';

export type ToastKind = 'success' | 'error' | 'info';

export interface ToastItem {
  id: string;
  message: string;
  kind: ToastKind;
}

interface ToastHostProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

export function ToastHost({ toasts, onDismiss }: ToastHostProps) {
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="fixed right-4 bottom-20 md:bottom-6 z-50 flex flex-col gap-2 max-w-[min(92vw,380px)] pointer-events-none"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          role="status"
          className={`pointer-events-auto flex items-center gap-3 px-4 py-3 rounded-xl border text-sm shadow-xl backdrop-blur-md transition-all ${
            toast.kind === 'error'
              ? 'bg-rose-50/95 dark:bg-[#2a1518]/95 border-rose-300 dark:border-[#8a3242] text-rose-900 dark:text-[#f7dde1]'
              : toast.kind === 'info'
                ? 'bg-cellar-surface/95 border-cellar-border text-cellar-text'
                : 'bg-cellar-surface/95 border-cellar-gold/60 text-cellar-text'
          }`}
        >
          {toast.kind === 'error' ? (
            <AlertCircle className="w-4 h-4 shrink-0 text-[#a32037] dark:text-[#e07d8e]" aria-hidden="true" />
          ) : toast.kind === 'info' ? (
            <Info className="w-4 h-4 shrink-0 text-cellar-gold" aria-hidden="true" />
          ) : (
            <Check className="w-4 h-4 shrink-0 text-cellar-gold" aria-hidden="true" />
          )}
          <span className="flex-1 leading-snug">{toast.message}</span>
          <button
            type="button"
            onClick={() => onDismiss(toast.id)}
            aria-label="Fermer la notification"
            className="text-cellar-muted hover:text-cellar-text transition-colors p-0.5 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>
  );
}
