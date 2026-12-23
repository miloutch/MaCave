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
    slotBg: 'bg-[#fdf2f4] hover:bg-[#fbe3e7] dark:bg-[#471722]/90 dark:hover:bg-[#5c1e2c]',
    slotBorder: 'border-[#dfb0b9] dark:border-[#8f3347]/75',
    swatchBg: 'bg-[#8b2635]',
    barFill: '#9e2a3b',
    textAccent: 'text-[#8b2635] dark:text-[#f0a5b2]',
  },
  Blanc: {
    label: 'Blanc',
    code: 'B',
    slotBg: 'bg-[#fbf7e9] hover:bg-[#f6eed2] dark:bg-[#3f351b]/90 dark:hover:bg-[#524523]',
    slotBorder: 'border-[#dfd0a2] dark:border-[#9e8543]/75',
    swatchBg: 'bg-[#b5923d]',
    barFill: '#c8a856',
    textAccent: 'text-[#856218] dark:text-[#ebd28f]',
  },
  Rosé: {
    label: 'Rosé',
    code: 'Rs',
    slotBg: 'bg-[#fdf3f5] hover:bg-[#fae6ea] dark:bg-[#47252d]/90 dark:hover:bg-[#5e313b]',
    slotBorder: 'border-[#e6bdc5] dark:border-[#a6606e]/75',
    swatchBg: 'bg-[#b36877]',
    barFill: '#c97d8b',
    textAccent: 'text-[#9e4557] dark:text-[#efb8c2]',
  },
  Effervescent: {
    label: 'Effervescent',
    code: 'Ef',
    slotBg: 'bg-[#f6f4ea] hover:bg-[#ece9d7] dark:bg-[#312e23]/90 dark:hover:bg-[#423e2e]',
    slotBorder: 'border-[#d4ceba] dark:border-[#999072]/75',
    swatchBg: 'bg-[#9c9372]',
    barFill: '#cfc59f',
    textAccent: 'text-[#6c6448] dark:text-[#ebe4cb]',
  },
  Liquoreux: {
    label: 'Liquoreux',
    code: 'Lq',
    slotBg: 'bg-[#fdf5ea] hover:bg-[#fae8d2] dark:bg-[#452b13]/90 dark:hover:bg-[#593818]',
    slotBorder: 'border-[#e4c295] dark:border-[#a86d31]/75',
    swatchBg: 'bg-[#b87124]',
    barFill: '#d48c3b',
    textAccent: 'text-[#935312] dark:text-[#f2c68f]',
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
