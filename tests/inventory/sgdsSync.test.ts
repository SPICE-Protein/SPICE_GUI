import { describe, expect, it } from 'vitest';
import { inventoryToSgds, sgdsToInventory } from '$lib/inventory/sgdsSync';
import { createInventoryItem } from '$lib/inventory/types';
import type { SgdsInventoryItem } from '$lib/sgds/types';

function remote(partial: Partial<SgdsInventoryItem> = {}): SgdsInventoryItem {
  return {
    id: 'inv_primer_legacy_1',
    library_id: 'lib_1',
    kind: 'primer',
    name: 'pUC19_Fwd_Seq',
    alias: '',
    description: '',
    organism: '',
    genotype: '',
    sequence: 'GTAAAACGACGGCCAGT',
    concentration: 100,
    concentration_unit: 'µM',
    quantity: 45,
    quantity_unit: 'µL',
    location: { box: 'Box A', position: 'A1' },
    status: 'available',
    qc: 'untested',
    tags: ['lims-migrated'],
    parent_ids: [],
    project_id: '',
    doc_id: '',
    created_by: 'usr_1',
    updated_by: 'usr_1',
    created_at: '2026-10-01T09:00:00+00:00',
    updated_at: '2026-10-02T09:00:00+00:00',
    ...partial,
  };
}

describe('inventory <-> document server mapping', () => {
  it('keeps ids, units, location and lineage when uploading', () => {
    const item = createInventoryItem({
      id: 'inv_primer_legacy_1',
      kind: 'primer',
      name: 'EGFP_C_term_His',
      sequence: 'CATCATCAT',
      concentration: 100,
      concentrationUnit: 'µM',
      quantity: 50,
      quantityUnit: 'µL',
      location: { freezer: 'F1', box: 'Box A', position: 'A1' },
      tags: ['lims-migrated'],
      parentIds: ['inv_strain_1'],
    });

    const payload = inventoryToSgds(item, { keepId: true });

    expect(payload.id).toBe('inv_primer_legacy_1');
    expect(payload.concentration).toBe(100);
    expect(payload.concentration_unit).toBe('µM');
    expect(payload.quantity_unit).toBe('µL');
    expect(payload.location).toEqual({ freezer: 'F1', box: 'Box A', position: 'A1' });
    expect(payload.parent_ids).toEqual(['inv_strain_1']);
    expect(payload).not.toHaveProperty('concentrationUnit');
  });

  it('leaves the id out when the server should mint one', () => {
    const payload = inventoryToSgds(createInventoryItem({ name: 'Sample' }));
    expect(payload).not.toHaveProperty('id');
  });

  it('turns an empty server record into a usable local item', () => {
    const item = sgdsToInventory(remote({ alias: '', concentration: null, location: {}, project_id: '' }));

    expect(item).not.toBeNull();
    expect(item?.id).toBe('inv_primer_legacy_1');
    expect(item?.concentration).toBeUndefined();
    expect(item?.alias).toBeUndefined();
    expect(item?.location).toEqual({});
    expect(item?.tags).toEqual(['lims-migrated']);
    expect(item?.quantity).toBe(45);
    expect(item?.createdAt).toBe(new Date('2026-10-01T09:00:00+00:00').toISOString());
  });

  it('drops records without a name instead of inventing one', () => {
    expect(sgdsToInventory(remote({ name: '   ' }))).toBeNull();
  });
});