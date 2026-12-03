// Translation between the local inventory item shape (camelCase, optional
// fields absent) and the Document Server record (snake_case, empty strings).
// Ids travel both ways so a desktop item keeps its lineage after it is
// uploaded to the shared server inventory.
import type { SgdsInventoryInput, SgdsInventoryItem } from '$lib/sgds/types';
import { normalizeInventoryItem, type InventoryItem } from './types';

function optional(value: string | null | undefined): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

/** Build the create/import payload. Ids are only sent when the caller wants
 *  the server to keep them (import and desktop-originated creates). */
export function inventoryToSgds(item: InventoryItem, options: { keepId?: boolean } = {}): SgdsInventoryInput {
  const location: SgdsInventoryInput['location'] = {};
  if (item.location.freezer) location.freezer = item.location.freezer;
  if (item.location.rack) location.rack = item.location.rack;
  if (item.location.box) location.box = item.location.box;
  if (item.location.position) location.position = item.location.position;
  return {
    ...(options.keepId ? { id: item.id } : {}),
    kind: item.kind,
    name: item.name,
    alias: item.alias ?? '',
    description: item.description ?? '',
    organism: item.organism ?? '',
    genotype: item.genotype ?? '',
    sequence: item.sequence ?? '',
    concentration: item.concentration ?? null,
    concentration_unit: item.concentrationUnit ?? '',
    quantity: item.quantity,
    quantity_unit: item.quantityUnit,
    location,
    status: item.status,
    qc: item.qc,
    tags: item.tags,
    parent_ids: item.parentIds,
    project_id: item.projectId ?? '',
    doc_id: item.docId ?? '',
  };
}

/** Server record -> local item. Returns null only when the server row has no
 *  usable name, which normalisation already rejects. */
export function sgdsToInventory(row: SgdsInventoryItem): InventoryItem | null {
  return normalizeInventoryItem({
    id: row.id,
    kind: row.kind,
    name: row.name,
    alias: row.alias,
    description: row.description,
    organism: row.organism,
    genotype: row.genotype,
    sequence: row.sequence,
    concentration: row.concentration ?? undefined,
    concentrationUnit: row.concentration_unit,
    quantity: row.quantity,
    quantityUnit: row.quantity_unit,
    location: {
      freezer: optional(row.location?.freezer),
      rack: optional(row.location?.rack),
      box: optional(row.location?.box),
      position: optional(row.location?.position),
    },
    status: row.status,
    qc: row.qc,
    tags: row.tags,
    parentIds: row.parent_ids,
    projectId: optional(row.project_id),
    docId: optional(row.doc_id),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}