import { describe, expect, it } from 'vitest';
import {
  MAX_REVISIONS,
  appendRevision,
  diffProject,
  makeRevision,
  restoreRevision,
  snapshotOf
} from '$lib/tools/data/revisions';
import { defaultDataProject, type DataProject, type DataRevision } from '$lib/tools/data/types';

function project(title = 'run 1'): DataProject {
  const base = defaultDataProject();
  return {
    ...base,
    title,
    source: { ...base.source, name: 'assay.csv', importedAt: '2026-01-01T00:00:00.000Z' },
    table: {
      headers: ['group', 'value'],
      rows: [
        ['a', '1'],
        ['a', '2'],
        ['b', '3']
      ]
    }
  };
}

function revision(snapshot: string, note = ''): DataRevision {
  return { id: note || 'r', at: new Date().toISOString(), note, snapshot };
}

describe('snapshotOf', () => {
  it('stores the analysis inputs and leaves the audit trail and history out', () => {
    const source = project();
    source.audit.push({ at: '2026-01-01T00:00:00Z', action: 'import', detail: '' });
    const snapshot = JSON.parse(snapshotOf(source)) as Record<string, unknown>;
    expect(snapshot.table).toEqual(source.table);
    expect(snapshot.view).toEqual(source.view);
    expect(snapshot.audit).toBeUndefined();
    expect(snapshot.revisions).toBeUndefined();
    expect(snapshot.savedAt).toBeUndefined();
  });
});

describe('makeRevision', () => {
  it('records the trimmed note', () => {
    const created = makeRevision(project(), '  first pass  ');
    expect(created.note).toBe('first pass');
    expect(created.snapshot).toBe(snapshotOf(project()));
  });
});

describe('appendRevision', () => {
  it('skips the same snapshot with the same note', () => {
    const target = project();
    const first = makeRevision(target, 'one');
    expect(appendRevision(target, first)).toBe(true);
    expect(appendRevision(target, makeRevision(target, 'one'))).toBe(false);
    expect(target.revisions).toHaveLength(1);
  });

  it('records a new note on unchanged content', () => {
    const target = project();
    appendRevision(target, makeRevision(target, 'import pasted.csv'));
    expect(appendRevision(target, makeRevision(target, 'baseline'))).toBe(true);
    expect(target.revisions.map((entry) => entry.note)).toEqual(['import pasted.csv', 'baseline']);
  });

  it('accepts the same content again once the newest entry differs', () => {
    const target = project();
    const first = makeRevision(target, 'one');
    appendRevision(target, first);
    target.title = 'run 2';
    appendRevision(target, makeRevision(target, 'two'));
    target.title = 'run 1';
    expect(appendRevision(target, first)).toBe(true);
    expect(target.revisions).toHaveLength(3);
  });

  it('drops the oldest versions once the count budget is reached', () => {
    const target = project();
    for (let index = 0; index <= MAX_REVISIONS; index += 1) {
      target.title = `run ${index}`;
      appendRevision(target, makeRevision(target, `v${index}`));
    }
    expect(target.revisions).toHaveLength(MAX_REVISIONS);
    expect(target.revisions[0].note).toBe('v1');
    expect(target.revisions[target.revisions.length - 1].note).toBe(`v${MAX_REVISIONS}`);
  });

  it('trims history down to the newest version when one snapshot exceeds the byte budget', () => {
    const target = project();
    for (let index = 0; index < 3; index += 1) {
      target.title = `small ${index}`;
      appendRevision(target, makeRevision(target, `s${index}`));
    }
    const huge = revision(JSON.stringify({ table: { headers: ['a'], rows: [] }, pad: 'x'.repeat(9_000_000) }), 'huge');
    appendRevision(target, huge);
    expect(target.revisions).toHaveLength(1);
    expect(target.revisions[0].id).toBe('huge');
  });
});

describe('restoreRevision', () => {
  it('rebuilds the stored inputs while keeping the audit trail and history', () => {
    const target = project('old title');
    const saved = makeRevision(target, 'baseline');
    appendRevision(target, saved);
    target.audit.push({ at: '2026-01-01T00:00:00Z', action: 'import', detail: 'assay.csv' });
    target.title = 'new title';
    target.table.rows.push(['b', '4']);

    const restored = restoreRevision(target, saved);
    expect(restored).not.toBeNull();
    expect(restored!.title).toBe('old title');
    expect(restored!.table.rows).toHaveLength(3);
    expect(restored!.audit.map((entry) => entry.action)).toEqual(['import', 'restore']);
    expect(restored!.revisions).toHaveLength(1);
    expect(target.audit.map((entry) => entry.action)).toEqual(['import']);
  });

  it('returns null for a snapshot that no longer parses', () => {
    expect(restoreRevision(project(), revision('{not json', 'broken'))).toBeNull();
  });
});

describe('diffProject', () => {
  it('lists only the fields that changed and quotes both sides', () => {
    const target = project('current');
    const base = { ...target, title: 'earlier' };
    base.table = { ...base.table, rows: base.table.rows.slice(0, 1) };
    const rows = diffProject(target, JSON.stringify(base));
    const fields = rows.map((row) => row.field);
    expect(fields).toContain('title');
    expect(fields).toContain('rows');
    expect(fields).not.toContain('alpha');

    const title = rows.find((row) => row.field === 'title');
    expect(title).toEqual({ field: 'title', before: '"earlier"', after: '"current"' });
  });

  it('reports an unreadable snapshot as one row instead of throwing', () => {
    expect(diffProject(project(), '{oops')).toEqual([
      { field: 'snapshot', before: 'unreadable', after: 'current' }
    ]);
  });
});
