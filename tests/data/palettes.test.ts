import { describe, expect, it } from 'vitest';
import { PALETTES } from '$lib/tools/data/palettes';

describe('journal palettes', () => {
  it('ships the ggsci Nature (NPG) palette unchanged', () => {
    const npg = PALETTES.find((palette) => palette.id === 'npg');
    expect(npg?.label).toBe('Nature (NPG)');
    expect(npg?.colors).toEqual([
      '#E64B35',
      '#4DBBD5',
      '#00A087',
      '#3C5488',
      '#F39B7F',
      '#8491B4',
      '#91D1C2',
      '#DC0000',
      '#7E6148',
      '#B09C85'
    ]);
  });

  it('includes the other journal and accessibility palettes', () => {
    for (const id of ['lancet', 'jama', 'nejm', 'aaas', 'okabeIto', 'brewerSet1', 'brewerDark2', 'grayscale', 'viridis']) {
      expect(PALETTES.some((palette) => palette.id === id)).toBe(true);
    }
  });

  it('keeps every discrete palette free of duplicate colours', () => {
    for (const palette of PALETTES.filter((entry) => !entry.continuous)) {
      expect(new Set(palette.colors).size).toBe(palette.colors.length);
      expect(palette.colors.length).toBeGreaterThanOrEqual(7);
    }
  });
});
