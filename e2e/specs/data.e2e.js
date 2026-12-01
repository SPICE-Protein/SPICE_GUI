// Data Studio: paste → parse → statistics → chart kinds → snapshot restore.
// Exports open native save dialogs, so they stay covered by unit tests.

import {
  resetApp,
  reloadApp,
  goNav,
  expectTestId,
  clickTestId,
  uploadManyTo
} from '../helpers.js';

const TABLE = [
  'condition,value',
  'Control,1.02',
  'Control,0.98',
  'Drug A,0.71',
  'Drug A,0.69',
  ''
].join('\n');

async function openData() {
  await resetApp();
  await goNav('tools');
  await expectTestId('tools-page');
  await clickTestId('tool-card-data');
  await expectTestId('tool-page');
  await expectTestId('data-tool');
}

async function pasteTable(text = TABLE) {
  const paste = await expectTestId('data-paste');
  await paste.setValue(text);
  await clickTestId('data-parse');
  await expectTestId('data-summary');
}

// The embedded driver's selectByAttribute does not fire `change`, so drive the
// native select explicitly.
async function setSelectValue(testId, value) {
  await browser.execute(
    (id, next) => {
      const select = document.querySelector(`[data-testid="${id}"]`);
      if (!(select instanceof HTMLSelectElement)) throw new Error(`select ${id} missing`);
      select.value = next;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    },
    testId,
    value
  );
}

async function waitForChart(kind) {
  await browser.waitUntil(
    () =>
      browser.execute((value) => {
        const chart = document.querySelector('[data-testid="data-chart"]');
        return Boolean(chart?.querySelector('svg')) && chart?.getAttribute('data-chart-kind') === value;
      }, kind),
    { timeout: 10000, timeoutMsg: `no ${kind} chart` }
  );
}

describe('Data Studio', () => {
  beforeEach(openData);

  it('parses a pasted table and shows statistics', async () => {
    await pasteTable();

    const summary = await (await expectTestId('data-summary')).getText();
    expect(summary).toContain('4');

    await clickTestId('data-tab-table');
    const preview = await expectTestId('data-table-preview');
    expect(await preview.getText()).toContain('Control');
    expect(await preview.getText()).toContain('Drug A');

    await clickTestId('data-tab-stats');
    const welch = await expectTestId('data-stat-row-welch-t');
    expect(await welch.getText()).toContain('Welch');
    const cells = await welch.$$('td');
    // Test, statistic, df, p, n, effect size: the p column must be a number.
    expect(await cells[3].getText()).not.toBe('—');
    await expectTestId('data-stat-row-mann-whitney');
  });

  it('renders every chart kind without a native dialog', async () => {
    // Three values per group so the Q–Q plot has points.
    await pasteTable(
      [
        'condition,value',
        'Control,1.02',
        'Control,0.98',
        'Control,1.01',
        'Drug A,0.71',
        'Drug A,0.69',
        'Drug A,0.72',
        ''
      ].join('\n')
    );
    await clickTestId('data-tab-chart');
    await expectTestId('data-chart');

    await expectTestId('data-chart-kind');
    const kinds = [
      'bar', 'groupedBar', 'stackedBar', 'box', 'violin', 'raincloud', 'strip', 'dot',
      'scatter', 'bubble', 'line', 'area', 'histogram', 'ecdf', 'pie', 'donut', 'qq'
    ];
    for (const kind of kinds) {
      await setSelectValue('data-chart-kind', kind);
      await waitForChart(kind);
    }
  });

  it('interpolates unknown samples from the fitted standard curve', async () => {
    await pasteTable(
      [
        'dose,response',
        '0.1,1.2',
        '0.3,1.6',
        '1,3.0',
        '3,6.0',
        '10,8.5',
        '30,9.5',
        ''
      ].join('\n')
    );

    await clickTestId('data-tab-chart');
    await setSelectValue('data-chart-kind', 'doseResponse');
    await waitForChart('doseResponse');

    const unknowns = await expectTestId('data-unknowns');
    await unknowns.setValue('5');
    await clickTestId('data-tab-stats');
    await expectTestId('data-curve-response-ec50');

    const row = await expectTestId('data-inverse-response-0');
    const cells = await row.$$('td');
    const solved = Number((await cells[2].getText()).replace(',', '.'));
    expect(Number.isFinite(solved)).toBe(true);
    expect(solved).toBeGreaterThan(0.1);
    expect(solved).toBeLessThan(30);
  });

  it('switches palettes, brackets and records the import in the history', async () => {
    await pasteTable();
    await clickTestId('data-tab-chart');
    await expectTestId('data-palette-npg');
    await clickTestId('data-palette-lancet');
    await browser.waitUntil(
      async () =>
        browser.execute(() =>
          (document.querySelector('[data-testid="data-chart"] svg')?.outerHTML ?? '').includes('#00468B')
        ),
      { timeout: 10000, timeoutMsg: 'chart did not pick up the Lancet palette' }
    );

    await setSelectValue('data-brackets', 'all');
    await expectTestId('data-bracket-style');

    const audit = await expectTestId('data-audit');
    expect(await audit.getText()).toContain('import');
  });

  it('reports the exact Kruskal–Wallis permutation when asked', async () => {
    const table = [
      'group,value',
      'a,1', 'a,2', 'a,3',
      'b,4', 'b,5', 'b,6',
      'c,7', 'c,8', 'c,9',
      ''
    ].join('\n');
    await (await expectTestId('data-paste')).setValue(table);
    await clickTestId('data-parse');
    await clickTestId('data-tab-stats');
    await clickTestId('data-exact');

    const row = await expectTestId('data-stat-row-kruskal-wallis');
    await browser.waitUntil(async () => (await row.getText()).includes('exact'), {
      timeout: 15000,
      timeoutMsg: 'Kruskal–Wallis never reported an exact permutation'
    });
    expect(await row.getText()).toContain('1680');
  });

  it('collects several files into a batch without replacing the table', async () => {
    await pasteTable();
    const before = await (await expectTestId('data-summary')).getText();
    await uploadManyTo('data-file-input', [
      { name: 'plate-a.csv', text: TABLE },
      { name: 'plate-b.csv', text: 'condition,value\nA,1\nB,2\n' }
    ]);
    const list = await expectTestId('data-batch-list');
    expect(await list.getText()).toContain('2');
    await expectTestId('data-run-batch');
    await clickTestId('data-clear-batch');
    expect(await (await expectTestId('data-summary')).getText()).toBe(before);
  });

  it('saves a version, compares it with the current table and restores it', async () => {
    await pasteTable();
    await (await expectTestId('data-revision-note')).setValue('baseline');
    await clickTestId('data-save-revision');

    const list = await expectTestId('data-revisions');
    expect(await list.getText()).toContain('baseline');

    await (await expectTestId('data-paste')).setValue(
      ['condition,value', 'Control,5.5', 'Control,5.6', 'Drug A,5.7', ''].join('\n')
    );
    await clickTestId('data-parse');
    const summary = await expectTestId('data-summary');
    await browser.waitUntil(async () => (await summary.getText()).includes('3 rows'), {
      timeout: 10000,
      timeoutMsg: 'the second table never replaced the first'
    });

    const clickRevision = (prefix) =>
      browser.execute((target) => {
        const items = Array.from(document.querySelectorAll('[data-testid="data-revisions"] li'));
        const row = items.find((item) => item.textContent?.includes('baseline'));
        row?.querySelector(`[data-testid^="${target}"]`)?.click();
      }, prefix);

    await clickRevision('data-diff-');
    const diff = await expectTestId('data-diff');
    expect(await diff.getText()).toContain('rows');

    await clickRevision('data-restore-');
    await clickTestId('data-tab-table');
    const preview = await expectTestId('data-table-preview');
    expect(await preview.getText()).toContain('1.02');
    expect(await (await expectTestId('data-audit')).getText()).toContain('restore');
  });

  it('adds a filter node to the graph and recomputes downstream', async () => {
    await pasteTable(
      [
        'condition,value',
        'Control,1.02',
        'Control,0.98',
        'Controls,A',
        'Drug A,0.71',
        'Drug A,0.69',
        'Drug A,0.72',
        ''
      ].join('\n')
    );
    await clickTestId('data-tab-graph');
    await expectTestId('data-graph');

    const nodeCount = () =>
      browser.execute(
        () => document.querySelectorAll('[data-testid="data-graph"] .svelte-flow__node').length
      );
    await browser.waitUntil(async () => (await nodeCount()) >= 2, {
      timeout: 10000,
      timeoutMsg: 'the starter graph never rendered'
    });

    await browser.execute(() => {
      const node = document.querySelector('[data-testid="data-graph"] .gnode');
      node?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await expectTestId('data-graph-inspector');

    await setSelectValue('data-graph-add-kind', 'filter');
    await clickTestId('data-graph-add');
    await browser.waitUntil(async () => (await nodeCount()) >= 3, {
      timeout: 10000,
      timeoutMsg: 'the filter node was not added'
    });

    await browser.waitUntil(
      async () =>
        (await browser.execute(
          () => document.querySelectorAll('[data-testid="data-graph"] .gnode-shape').length
        )) >= 2,
      { timeout: 15000, timeoutMsg: 'the graph never produced table outputs' }
    );

    // The filter inspector edits a live condition list.
    await expectTestId('data-graph-condition');
  });

  it('runs contingency and Lua script nodes without errors', async () => {
    await pasteTable(
      [
        'condition,outcome',
        'Control,yes',
        'Control,no',
        'Drug A,yes',
        'Drug A,yes',
        'Drug A,no',
        'Control,yes',
        ''
      ].join('\n')
    );
    await clickTestId('data-tab-graph');
    await expectTestId('data-graph');

    const nodeCount = () =>
      browser.execute(
        () => document.querySelectorAll('[data-testid="data-graph"] .svelte-flow__node').length
      );
    const selectSource = () =>
      browser.execute(() => {
        const node = document.querySelector('[data-testid="data-graph"] .gnode');
        node?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      });

    await browser.waitUntil(async () => (await nodeCount()) >= 2, {
      timeout: 10000,
      timeoutMsg: 'the starter graph never rendered'
    });

    await selectSource();
    await setSelectValue('data-graph-add-kind', 'contingency');
    await clickTestId('data-graph-add');
    await browser.waitUntil(async () => (await nodeCount()) >= 3, { timeout: 10000 });
    await expectTestId('data-graph-contingency');

    await selectSource();
    await setSelectValue('data-graph-add-kind', 'script');
    await clickTestId('data-graph-add');
    await browser.waitUntil(async () => (await nodeCount()) >= 4, { timeout: 10000 });

    await browser.waitUntil(
      async () =>
        (await browser.execute(
          () => document.querySelectorAll('[data-testid="data-graph"] .gnode-shape').length
        )) >= 3,
      { timeout: 20000, timeoutMsg: 'the script node never returned a table' }
    );

    const errors = await browser.execute(() =>
      Array.from(document.querySelectorAll('[data-testid="data-graph"] .gnode-error'))
        .map((node) => node.textContent)
        .join(' | ')
    );
    expect(errors).toBe('');
  });

  it('restores the table snapshot after a reload', async () => {
    await pasteTable();
    await browser.pause(1500);
    await reloadApp();
    await goNav('tools');
    await clickTestId('tool-card-data');
    const summary = await (await expectTestId('data-summary')).getText();
    expect(summary).toContain('4');
  });
});
