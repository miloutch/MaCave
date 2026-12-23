import type { WineColor } from '../types/cellar';

export interface WineColorToken {
  label: WineColor;
  code: string;
  slotBg: string;
  slotBorder: string;
  swatchBg: string;
  barFill: string;
  textAccent: string;
}

export const WINE_COLOR_TOKENS: Record<WineColor, WineColorToken> = {
  Rouge: {
    label: 'Rouge',
    code: 'R',
    slotBg: 'bg-[#4f1824]/85 hover:bg-[#641f2e]',
    slotBorder: 'border-[#8f3347]/70',
    swatchBg: 'bg-[#8a263a]',
    barFill: '#9e2e45',
    textAccent: 'text-[#e39aa8]',
  },
  Blanc: {
    label: 'Blanc',
    code: 'B',
    slotBg: 'bg-[#453a1d]/85 hover:bg-[#594b25]',
    slotBorder: 'border-[#9e8543]/70',
    swatchBg: 'bg-[#b5994d]',
    barFill: '#c8a856',
    textAccent: 'text-[#e6cf8e]',
  },
  Rosé: {
    label: 'Rosé',
    code: 'Rs',
    slotBg: 'bg-[#4f2a32]/85 hover:bg-[#663640]',
    slotBorder: 'border-[#a6606e]/70',
    swatchBg: 'bg-[#b36877]',
    barFill: '#c97d8b',
    textAccent: 'text-[#ebb5bf]',
  },
  Effervescent: {
    label: 'Effervescent',
    code: 'Ef',
    slotBg: 'bg-[#363226]/90 hover:bg-[#474232]',
    slotBorder: 'border-[#999072]/70',
    swatchBg: 'bg-[#b8af8c]',
    barFill: '#cfc59f',
    textAccent: 'text-[#e8e1c8]',
  },
  Liquoreux: {
    label: 'Liquoreux',
    code: 'Lq',
    slotBg: 'bg-[#4a2e14]/85 hover:bg-[#613c1a]',
    slotBorder: 'border-[#a86d31]/70',
    swatchBg: 'bg-[#c27a2d]',
    barFill: '#d48c3b',
    textAccent: 'text-[#f0c28b]',
  },
};

export const WINE_COLORS: WineColor[] = [
  'Rouge',
  'Blanc',
  'Rosé',
  'Effervescent',
  'Liquoreux',
];

export function formatEuro(value: number): string {
  return new Intl.NumberFormat('fr-FR', {
    style: 'currency',
    currency: 'EUR',
    maximumFractionDigits: Math.abs(value) >= 1000 ? 0 : 2,
  }).format(value);
}

export function formatSignedEuro(value: number): string {
  const rounded = Math.abs(value) < 0.005 ? 0 : value;
  const formatted = formatEuro(Math.abs(rounded));
  if (rounded > 0) return `+${formatted}`;
  if (rounded < 0) return `−${formatted}`;
  return formatted;
}

export function formatSignedPct(value: number): string {
  const rounded = Math.abs(value) < 0.05 ? 0 : Math.round(value * 10) / 10;
  const num = new Intl.NumberFormat('fr-FR', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 1,
  }).format(Math.abs(rounded));
  if (rounded > 0) return `+${num} %`;
  if (rounded < 0) return `−${num} %`;
  return `${num} %`;
}

export function formatShortDate(iso: string): string {
  try {
    return new Intl.DateTimeFormat('fr-FR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}
