// Fixture-independent Document Server smoke. The default suite runs it against
// the local SGDS stand-in; setting SGDS_E2E_URL/SGDS_E2E_TOKEN points the same
// flow at a real deployment.
import {
  clickTestId,
  expectTestId,
  goNav,
  resetApp,
} from '../helpers.js';

async function connectServer() {
  await goNav('settings');
  await expectTestId('sgds-settings');
  const url = await $('[data-testid="sgds-settings-url"]');
  await url.waitForDisplayed({ timeout: 15000 });
  await url.setValue(process.env.SGDS_E2E_URL || 'http://127.0.0.1:43120');
  const token = await $('[data-testid="sgds-settings-token"]');
  await token.setValue(process.env.SGDS_E2E_TOKEN || 'sgds_e2e');
  await clickTestId('sgds-settings-connect');
  await browser.waitUntil(
    async () => {
      const status = await $('[data-testid="sgds-settings-status"]');
      return (await status.getText()).includes('Connected');
    },
    { timeout: 30000, timeoutMsg: 'document server did not connect' },
  );
}

describe('Document Server remote smoke', () => {
  before(async () => {
    await resetApp('en');
  });

  it('connects, lists a library and opens the workspace', async () => {
    await connectServer();
    await clickTestId('nav-documents');
    await expectTestId('documents-page');
    await expectTestId('sgds-browser');
    const library = await expectTestId('sgds-library-select');
    expect((await library.getValue()).length).toBeGreaterThan(0);
    const heading = await $('.docs-heading p');
    expect((await heading.getText()).trim().length).toBeGreaterThan(0);
  });

  it('opens a folder and a document', async () => {
    await browser.waitUntil(
      async () => (await $$('[data-testid^="sgds-folder-row-"]')).length > 0,
      { timeout: 15000, timeoutMsg: 'folder list stayed empty' },
    );
    const folderCount = (await $$('[data-testid^="sgds-folder-row-"]')).length;
    let docRows = await $$('[data-testid^="sgds-doc-"]');
    for (let i = 0; i < folderCount && !docRows.length; i += 1) {
      const folder = (await $$('[data-testid^="sgds-folder-row-"]'))[i];
      if (!folder) continue;
      await folder.click();
      await browser
        .waitUntil(
          async () => (await $$('[data-testid^="sgds-doc-"]')).length > 0,
          { timeout: 10000 },
        )
        .catch(() => {});
      docRows = await $$('[data-testid^="sgds-doc-"]');
    }
    expect(docRows.length).toBeGreaterThan(0);
    await docRows[0].click();
    await expectTestId('sgds-preview');
    const name = await $('.sgds-inspector-name');
    expect((await name.getText()).trim().length).toBeGreaterThan(0);
  });

  it('opens the discussion list and a thread', async () => {
    await clickTestId('sgds-tab-threads');
    await expectTestId('sgds-threads');
    await browser.waitUntil(
      async () => (await $$('[data-testid^="sgds-thread-row-"]')).length > 0,
      { timeout: 10000, timeoutMsg: 'thread list stayed empty' },
    );
    const rows = await $$('[data-testid^="sgds-thread-row-"]');
    expect(rows.length).toBeGreaterThan(0);
    await rows[0].click();
    const detail = await expectTestId('sgds-thread-detail');
    await browser.waitUntil(
      async () => (await detail.getText()).trim().length > 0,
      { timeout: 15000, timeoutMsg: 'thread detail stayed empty' },
    );
  });

  it('keeps the layout inside the viewport', async () => {
    await clickTestId('sgds-tab-files');
    const layout = await browser.execute(() => {
      const page = document.querySelector('.docs-page');
      const inspector = document.querySelector('.sgds-inspector')?.getBoundingClientRect();
      return {
        overflow: page ? page.scrollWidth - page.clientWidth : 0,
        inspectorRight: inspector?.right ?? 0,
        innerWidth: window.innerWidth,
      };
    });
    expect(layout.overflow).toBeLessThanOrEqual(1);
    expect(layout.inspectorRight).toBeLessThanOrEqual(layout.innerWidth + 1);
  });
});