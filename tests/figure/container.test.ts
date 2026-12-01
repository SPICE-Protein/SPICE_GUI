import { describe, expect, it } from 'vitest';
import {
  FIGURE_FILE_EXTENSION,
  decodeFigureFile,
  encodeFigureFile,
  looksLikeFigureContainer,
  readFigureFile
} from '$lib/tools/figure/container';
import {
  baseNode,
  createFigureDocument,
  type FigureDocument,
  type ImageNode
} from '$lib/tools/figure/types';
import { bytesToBase64 } from '$lib/tools/shared/canvas';

/** Deterministic pseudo-random bytes, so the image is not gzip-friendly. */
function noise(length: number): Uint8Array {
  const out = new Uint8Array(length);
  let state = 0x12345678;
  for (let index = 0; index < length; index += 1) {
    state = (state * 1664525 + 1013904223) >>> 0;
    out[index] = state & 0xff;
  }
  return out;
}

function imageNode(dataUrl: string): ImageNode {
  return {
    ...baseNode('image', 20, 30, 120, 80),
    type: 'image',
    name: 'Micrograph',
    dataUrl,
    mime: 'image/png',
    fit: 'contain',
    flipX: false,
    flipY: false
  };
}

function documentWithImage(bytes = noise(1024)): FigureDocument {
  const doc = createFigureDocument('Panel / one', 180, 120);
  doc.nodes = [
    { ...baseNode('rect', 10, 10, 40, 30), type: 'rect', name: 'Box' },
    imageNode(`data:image/png;base64,${bytesToBase64(bytes)}`)
  ];
  return doc;
}

describe('SPFG container', () => {
  it('round-trips the document and rebuilds the image data URL', async () => {
    const source = documentWithImage();
    const bytes = await encodeFigureFile(source);
    expect(looksLikeFigureContainer(bytes)).toBe(true);
    expect(bytes[4]).toBe(1);
    expect(FIGURE_FILE_EXTENSION).toBe('spicefig');

    const restored = await readFigureFile(bytes);
    expect(restored).not.toBeNull();
    expect(restored!.name).toBe('Panel / one');
    expect(restored!.widthMm).toBe(180);
    expect(restored!.nodes).toHaveLength(2);
    const image = restored!.nodes.find((node) => node.type === 'image') as ImageNode;
    expect(image.dataUrl).toBe((source.nodes[1] as ImageNode).dataUrl);
    expect(image.mime).toBe('image/png');
    expect(restored!.nodes[0]).toMatchObject({ type: 'rect', name: 'Box' });
  });

  it('stores images as binary records instead of base64 in the JSON', async () => {
    const source = documentWithImage(noise(16_384));
    const bytes = await encodeFigureFile(source);
    const jsonSize = new TextEncoder().encode(JSON.stringify(source)).length;
    expect(bytes.length).toBeLessThan(jsonSize);
  });

  it('accepts a legacy JSON figure', async () => {
    const legacy = documentWithImage(noise(64));
    const bytes = new TextEncoder().encode(JSON.stringify(legacy));
    const restored = await readFigureFile(bytes);
    expect(restored?.name).toBe('Panel / one');
    expect((restored?.nodes[1] as ImageNode).dataUrl).toContain('data:image/png;base64,');
  });

  it('reports truncated and unrelated files instead of inventing a figure', async () => {
    const bytes = await encodeFigureFile(documentWithImage(noise(64)));
    const cut = bytes.slice(0, 24);
    expect(await readFigureFile(cut)).toBeNull();
    await expect(decodeFigureFile(cut)).rejects.toThrow();

    const unrelated = new TextEncoder().encode('{"hello":1}');
    expect(await readFigureFile(unrelated)).toBeNull();
    expect(await readFigureFile(new Uint8Array())).toBeNull();
  });
});