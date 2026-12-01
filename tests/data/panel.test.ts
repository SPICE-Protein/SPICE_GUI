import { describe, expect, it } from 'vitest';
import { renderPanel, svgInner } from '$lib/tools/data/panel';

const chart = (title: string, color: string) => ({
  title,
  svg: `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="480" viewBox="0 0 900 480"><rect x="10" y="10" width="20" height="20" fill="${color}"/></svg>`,
  width: 900,
  height: 480
});

describe('renderPanel', () => {
  it('places charts in a grid with titles and a white background', () => {
    const doc = renderPanel([chart('A', '#ff0000'), chart('B', '#00ff00'), chart('C', '#0000ff')], 2, 10, true);
    expect(doc.width).toBe(2 * 900 + 10);
    expect(doc.height).toBe(2 * (480 + 22) + 10);
    expect(doc.svg).toContain('>A</text>');
    expect(doc.svg).toContain('#0000ff');
    expect(doc.svg.match(/<svg /g)?.length).toBe(4);
  });

  it('drops titles when asked and keeps single-column output', () => {
    const doc = renderPanel([chart('A', '#123456')], 1, 0, false);
    expect(doc.width).toBe(900);
    expect(doc.height).toBe(480);
    expect(doc.svg).not.toContain('font-weight="bold"');
  });

  it('returns a placeholder instead of an invalid empty svg', () => {
    const doc = renderPanel([], 2, 12, true);
    expect(doc.svg).toContain('No charts connected');
    expect(doc.width).toBe(600);
  });

  it('extracts inner markup without the outer tag', () => {
    const inner = svgInner(chart('A', '#fff').svg);
    expect(inner.startsWith('<rect')).toBe(true);
    expect(inner).not.toContain('<svg');
  });
});