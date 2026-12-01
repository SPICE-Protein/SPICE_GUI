import { describe, expect, it } from 'vitest';
import {
  TEXT_ASCENT_EM,
  TEXT_DESCENT_EM,
  baselineFromBottom,
  baselineFromMiddle,
  baselineFromTop,
} from '$lib/tools/shared/textBaseline';
import { buildFigureGeometry } from '$lib/tools/annotate/layout';
import { DEFAULT_LAYOUT } from '$lib/tools/annotate/types';
import { figureToSvg as annotateSvg } from '$lib/tools/annotate/render';
import type { AnnotateProject } from '$lib/tools/annotate/types';
import { figureToSvg as gelSvg } from '$lib/tools/gel/render';
import type { FigureLayout, TextStyle } from '$lib/tools/gel/figure';

function annotateProject(text: string): AnnotateProject {
  return {
    version: 1,
    name: 'Baseline check',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    panels: [],
    annotations: [
      {
        kind: 'text',
        id: 'text-1',
        color: '#111111',
        x: 10,
        y: 20,
        text,
        fontSizePt: 12,
        background: 'none',
        paddingPt: 2,
      },
    ],
    layout: { ...DEFAULT_LAYOUT },
  };
}

function gelLayout(style: TextStyle): FigureLayout {
  return {
    width: 200,
    height: 100,
    gel: { x: 0, y: 0, w: 100, h: 100 },
    crop: { left: 0, top: 0, right: 0, bottom: 0 },
    gelDark: false,
    fontFamily: 'Arial',
    items: [
      {
        kind: 'text',
        x: 30,
        y: 40,
        text: 'Lane',
        style,
        bbox: { x: 30, y: 30, w: 40, h: 12 },
      },
    ],
  };
}

describe('text baselines', () => {
  it('offsets an alphabetic baseline from every canvas anchor', () => {
    expect(baselineFromTop(20, 16)).toBeCloseTo(20 + 16 * TEXT_ASCENT_EM, 6);
    expect(baselineFromBottom(40, 16)).toBeCloseTo(40 - 16 * TEXT_DESCENT_EM, 6);
    expect(baselineFromMiddle(40, 16)).toBeCloseTo(
      40 + 16 * ((TEXT_ASCENT_EM - TEXT_DESCENT_EM) / 2),
      6,
    );
  });
});

describe('annotate SVG text placement', () => {
  it('starts text at the top of its block instead of one ascent above it', () => {
    const project = annotateProject('Line 1\nLine 2');
    const geometry = buildFigureGeometry(project);
    const svg = annotateSvg(
      project,
      geometry,
      () => null,
      new Map([
        [
          'text-1',
          {
            id: 'text-1',
            box: { x: 10, y: 20, w: 60, h: 40 },
            fontPx: 16,
            lines: ['Line 1', 'Line 2'],
            barLength: null,
            frame: null,
          },
        ],
      ]),
    );
    expect(svg).not.toContain('dominant-baseline');
    expect(svg).toContain('x="10.00" y="34.40"');
    expect(svg).toContain('x="10.00" y="54.40"');
  });
});

describe('gel figure SVG text placement', () => {
  function yFor(style: TextStyle): string {
    const svg = gelSvg(gelLayout(style), 'data:image/png;base64,AA==', 10, 10);
    expect(svg).not.toContain('dominant-baseline');
    const match = /<text x="30(?:\.00)?" y="([\d.]+)"/.exec(svg);
    if (!match) throw new Error('gel text not found');
    return match[1];
  }

  it('matches the canvas textBaseline anchors', () => {
    expect(yFor({ family: 'Arial', size: 10, color: '#111111', baseline: 'top' })).toBe('49.00');
    expect(yFor({ family: 'Arial', size: 10, color: '#111111', baseline: 'middle' })).toBe('43.50');
    expect(yFor({ family: 'Arial', size: 10, color: '#111111', baseline: 'bottom' })).toBe('38.00');
    expect(yFor({ family: 'Arial', size: 10, color: '#111111', baseline: 'alphabetic' })).toBe('40.00');
    expect(yFor({ family: 'Arial', size: 10, color: '#111111' })).toBe('40.00');
  });
});