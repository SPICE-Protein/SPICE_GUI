// Raster export and project-file (JSON) round-tripping.
import type {
  MetaEntry,
  PaletteId,
  SerializedNode,
  TreeNode,
  TreeMetadata,
  TreeProject,
  TreeSettings
} from './types';
import { defaultSettings, PALETTES, PALETTE_IDS } from './types';

export class TreeProjectError extends Error {
  constructor(message = 'invalid project') {
    super(message);
    this.name = 'TreeProjectError';
  }
}

// Rasterising lives in the shared module so every tool exports identically.
export type { PngResult } from '$lib/tools/shared/svgRaster';
export { svgToPng } from '$lib/tools/shared/svgRaster';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function normalizeSettings(raw: unknown): TreeSettings {
  const base = defaultSettings();
  if (!isRecord(raw)) return base;
  const mode = raw.mode;
  if (mode === 'phylogram' || mode === 'cladogram' || mode === 'circular') base.mode = mode;
  if (typeof raw.fontSize === 'number' && Number.isFinite(raw.fontSize)) base.fontSize = clamp(raw.fontSize, 6, 36);
  if (typeof raw.branchWidth === 'number' && Number.isFinite(raw.branchWidth)) base.branchWidth = clamp(raw.branchWidth, 0.5, 8);
  if (typeof raw.labelAngle === 'number' && Number.isFinite(raw.labelAngle)) base.labelAngle = clamp(raw.labelAngle, 0, 90);
  if (typeof raw.supportThreshold === 'number' && Number.isFinite(raw.supportThreshold)) base.supportThreshold = clamp(raw.supportThreshold, 0, 100);
  if (typeof raw.showBranchLengths === 'boolean') base.showBranchLengths = raw.showBranchLengths;
  if (typeof raw.showSupport === 'boolean') base.showSupport = raw.showSupport;
  if (typeof raw.showNodeDots === 'boolean') base.showNodeDots = raw.showNodeDots;
  if (typeof raw.showScaleBar === 'boolean') base.showScaleBar = raw.showScaleBar;
  if (raw.theme === 'dark' || raw.theme === 'light') base.theme = raw.theme;
  return base;
}

export function normalizeMetadata(raw: unknown): TreeMetadata {
  if (!isRecord(raw)) return { entries: [], paletteId: 'default' };
  const entries: MetaEntry[] = [];
  if (Array.isArray(raw.entries)) {
    for (const item of raw.entries) {
      if (!isRecord(item)) continue;
      if (typeof item.leaf !== 'string' || !item.leaf.trim()) continue;
      const group = typeof item.group === 'string' ? item.group : '';
      const color = typeof item.color === 'string' ? item.color : null;
      entries.push({ leaf: item.leaf, group, color });
    }
  }
  const paletteId: PaletteId = typeof raw.paletteId === 'string' && PALETTE_IDS.includes(raw.paletteId as PaletteId)
    ? raw.paletteId as PaletteId
    : 'default';
  if (!PALETTES[paletteId]) return { entries, paletteId: 'default' };
  return { entries, paletteId };
}

export function nodeToSerialized(node: TreeNode): SerializedNode {
  return {
    id: node.id,
    name: node.name,
    length: node.length,
    support: node.support,
    comment: node.comment,
    children: node.children.map(nodeToSerialized)
  };
}

function normalizeSerialized(raw: unknown, usedIds: Set<string>, counter: { value: number }): SerializedNode {
  if (!isRecord(raw)) throw new TreeProjectError('node is not an object');
  let id = typeof raw.id === 'string' && raw.id ? raw.id : '';
  while (!id || usedIds.has(id)) {
    id = `p${counter.value++}`;
  }
  usedIds.add(id);

  const name = typeof raw.name === 'string' ? raw.name : '';
  const length = typeof raw.length === 'number' && Number.isFinite(raw.length) ? raw.length : null;
  const support = typeof raw.support === 'number' && Number.isFinite(raw.support) ? raw.support : null;
  const comment = typeof raw.comment === 'string' ? raw.comment : null;
  const children = Array.isArray(raw.children)
    ? raw.children.map((child) => normalizeSerialized(child, usedIds, counter))
    : [];

  return { id, name, length, support, comment, children };
}

export function deserializeTree(raw: unknown): TreeNode {
  const normalized = normalizeSerialized(raw, new Set<string>(), { value: 1 });
  return toTree(normalized);
}

function toTree(node: SerializedNode): TreeNode {
  return {
    id: node.id,
    name: node.name,
    length: node.length,
    support: node.support,
    comment: node.comment,
    children: node.children.map(toTree)
  };
}

export function parseProjectJson(text: string): TreeProject {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new TreeProjectError('not JSON');
  }
  if (!isRecord(raw)) throw new TreeProjectError('project is not an object');
  if (raw.format !== 'spice-tree') throw new TreeProjectError('unknown format');
  if (raw.version !== 1) throw new TreeProjectError('unknown version');
  if (typeof raw.originalNewick !== 'string') throw new TreeProjectError('missing Newick');
  if (!isRecord(raw.tree)) throw new TreeProjectError('missing tree');

  const tree = normalizeSerialized(raw.tree, new Set<string>(), { value: 1 });
  const collapsedIds = Array.isArray(raw.collapsedIds)
    ? raw.collapsedIds.filter((id): id is string => typeof id === 'string')
    : [];

  return {
    format: 'spice-tree',
    version: 1,
    originalNewick: raw.originalNewick,
    tree,
    rooted: typeof raw.rooted === 'boolean' ? raw.rooted : true,
    sourceName: typeof raw.sourceName === 'string' ? raw.sourceName : null,
    collapsedIds,
    settings: normalizeSettings(raw.settings),
    metadata: normalizeMetadata(raw.metadata),
    title: typeof raw.title === 'string' ? raw.title : '',
    caption: typeof raw.caption === 'string' ? raw.caption : '',
    savedAt: typeof raw.savedAt === 'string' ? raw.savedAt : new Date().toISOString()
  };
}

export function serializeProject(project: TreeProject): string {
  return JSON.stringify(project, null, 2);
}
