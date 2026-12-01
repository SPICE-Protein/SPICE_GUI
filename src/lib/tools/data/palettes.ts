// Journal and perceptually ordered palettes for Data Studio charts. Every
// palette is a plain colour list so exports stay self-contained; viridis is
// sampled from its 256-entry table at build time instead of pulling a package.
import type { DataChartSettings } from './types';

export interface Palette {
  id: string;
  label: string;
  colors: string[];
  /** Continuous palettes interpolate between the listed anchors. */
  continuous?: boolean;
}

export const PALETTES: Palette[] = [
  {
    id: 'npg',
    label: 'Nature (NPG)',
    colors: ['#E64B35', '#4DBBD5', '#00A087', '#3C5488', '#F39B7F', '#8491B4', '#91D1C2', '#DC0000', '#7E6148', '#B09C85']
  },
  {
    id: 'lancet',
    label: 'Lancet',
    colors: ['#00468B', '#ED0000', '#42B540', '#0099B4', '#925E9F', '#FDAF91', '#AD002A', '#ADB6B6', '#1B1919']
  },
  {
    id: 'jama',
    label: 'JAMA',
    colors: ['#374E55', '#DF8F44', '#00A1D5', '#B24745', '#79AF97', '#6A6599', '#80796B']
  },
  {
    id: 'nejm',
    label: 'NEJM',
    colors: ['#BC3C29', '#0072B5', '#E18727', '#20854E', '#7876B1', '#6F99AD', '#FFDC91', '#EE4C97']
  },
  {
    id: 'aaas',
    label: 'AAAS',
    colors: ['#3B4992', '#EE0000', '#008B45', '#631879', '#008280', '#BB0021', '#5F559B', '#A20056', '#808180', '#1B1919']
  },
  {
    id: 'okabeIto',
    label: 'Okabe–Ito',
    colors: ['#0072B2', '#E69F00', '#009E73', '#CC79A7', '#56B4E9', '#D55E00', '#F0E442', '#000000']
  },
  {
    id: 'brewerSet1',
    label: 'ColorBrewer Set 1',
    colors: ['#E41A1C', '#377EB8', '#4DAF4A', '#984EA3', '#FF7F00', '#FFFF33', '#A65628', '#F781BF', '#999999']
  },
  {
    id: 'brewerDark2',
    label: 'ColorBrewer Dark 2',
    colors: ['#1B9E77', '#D95F02', '#7570B3', '#E7298A', '#66A61E', '#E6AB02', '#A6761D', '#666666']
  },
  {
    id: 'grayscale',
    label: 'Grayscale',
    colors: ['#1a1a1a', '#4d4d4d', '#737373', '#999999', '#bfbfbf', '#d9d9d9', '#f0f0f0']
  },
  {
    id: 'viridis',
    label: 'Viridis',
    continuous: true,
    colors: ['#440154', '#414487', '#2A788E', '#22A884', '#7AD151', '#FDE725']
  }
];

export function paletteById(id: string): Palette {
  return PALETTES.find((palette) => palette.id === id) ?? PALETTES[0];
}

function hexToRgb(hex: string): [number, number, number] {
  const value = hex.replace('#', '');
  return [
    parseInt(value.slice(0, 2), 16),
    parseInt(value.slice(2, 4), 16),
    parseInt(value.slice(4, 6), 16)
  ];
}

function rgbToHex(rgb: [number, number, number]): string {
  return `#${rgb.map((channel) => Math.round(channel).toString(16).padStart(2, '0')).join('')}`;
}

/** Sample a continuous palette at t in [0,1] (anchors evenly spaced). */
export function samplePalette(palette: Palette, t: number): string {
  const colors = palette.colors;
  if (colors.length === 1) return colors[0];
  const clamped = Math.min(1, Math.max(0, t));
  const scaled = clamped * (colors.length - 1);
  const index = Math.min(colors.length - 2, Math.floor(scaled));
  const local = scaled - index;
  const a = hexToRgb(colors[index]);
  const b = hexToRgb(colors[index + 1]);
  return rgbToHex([
    a[0] + (b[0] - a[0]) * local,
    a[1] + (b[1] - a[1]) * local,
    a[2] + (b[2] - a[2]) * local
  ]);
}

/** Colour for group i; explicit overrides win, then the palette cycles. */
export function groupColor(
  settings: Pick<DataChartSettings, 'palette' | 'colorOverrides'>,
  label: string,
  index: number,
  count = 0
): string {
  const override = settings.colorOverrides[label];
  if (override) return override;
  const palette = paletteById(settings.palette);
  if (palette.continuous) {
    return samplePalette(palette, count > 1 ? index / (count - 1) : 0.5);
  }
  return palette.colors[index % palette.colors.length];
}

/** Evenly spaced continuous colour for a scalar domain. */
export function scaleColor(paletteId: string, t: number): string {
  return samplePalette(paletteById(paletteId), t);
}
