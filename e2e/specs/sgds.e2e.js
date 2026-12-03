// Document Server: settings connection, file browser, edit lock, upload,
// download preview and discussion flow against the local SGDS stand-in.
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  clickTestId,
  expectTestId,
  goNav,
  resetApp,
  uploadTo,
} from '../helpers.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const uploadFixture = path.join(here, '..', 'fixtures', 'sgds-upload.txt');

async function connectServer() {
  await goNav('settings');
  await expectTestId('sgds-settings');
  const url = await $('[data-testid="sgds-settings-url"]');
  const token = await $('[data-testid="sgds-settings-token"]');
  await url.waitForDisplayed({ timeout: 15000 });
  await url.setValue(process.env.SGDS_E2E_URL || 'http://127.0.0.1:43120');
  await token.setValue(process.env.SGDS_E2E_TOKEN || 'sgds_e2e');
  await clickTestId('sgds-settings-connect');
  await browser.waitUntil(
    async () => {
      const status = await $('[data-testid="sgds-settings-status"]');
      return (await status.getText()).includes('E2E Lab');
    },
    { timeout: 20000, timeoutMsg: 'document server did not connect' },
  );
}

async function openDocumentServer() {
  await clickTestId('nav-documents');
  await expectTestId('documents-page');
  await expectTestId('sgds-browser');
}

describe('Document Server', () => {
  before(async () => {
    await resetApp('en');
  });

  it('connects from settings and reveals the navigation tab', async () => {
    await connectServer();
    await clickTestId('nav-documents');
    await expectTestId('documents-page');
    await expectTestId('sgds-browser');
    await expectTestId('sgds-library-select');
  });

  it('saves a project to the document server', async () => {
    await clickTestId('nav-project');
    await expectTestId('project-workbench');
    await clickTestId('project-new');
    const nameInput = await expectTestId('project-new-name');
    await nameInput.setValue('Server project');
    await clickTestId('project-new-create');
    await expectTestId('project-name');

    await clickTestId('project-save');
    await expectTestId('project-save-target');
    await clickTestId('project-save-server');
    await expectTestId('sgds-save-dialog');
    await clickTestId('sgds-save-confirm');
    await browser.waitUntil(
      async () => !(await $('[data-testid="sgds-save-dialog"]').isExisting()),
      { timeout: 20000, timeoutMsg: 'project upload dialog did not close' },
    );
  });

  it('browses folders and renders a text preview', async () => {
    await openDocumentServer();
    await clickTestId('sgds-folder-fld_projects');
    await clickTestId('sgds-doc-doc_welcome');
    const preview = await expectTestId('sgds-text-preview');
    await browser.waitUntil(
      async () => (await preview.getText()).includes('Initial lab note.'),
      { timeout: 15000, timeoutMsg: 'document preview did not load' },
    );
  });

  it('takes an edit lock, saves a new version and releases the lock', async () => {
    await clickTestId('sgds-acquire-lock');
    const editor = await expectTestId('sgds-edit-text');
    await editor.setValue('Edited from the Document Server E2E.\n');
    await clickTestId('sgds-save-content');
    await browser.waitUntil(
      async () => {
        const editorAfterSave = await $('[data-testid="sgds-edit-text"]');
        return (await editorAfterSave.getValue()).includes('Edited from the Document Server E2E.');
      },
      { timeout: 15000, timeoutMsg: 'edited document did not save' },
    );
    await clickTestId('sgds-release-lock');
    await expectTestId('sgds-acquire-lock');
    const preview = await expectTestId('sgds-text-preview');
    await browser.waitUntil(
      async () => (await preview.getText()).includes('Edited from the Document Server E2E.'),
      { timeout: 15000, timeoutMsg: 'saved preview did not refresh' },
    );
  });

  it('uploads a file into the root folder', async () => {
    await clickTestId('sgds-folder-root');
    await uploadTo('sgds-file-input', uploadFixture);
    await browser.waitUntil(
      async () => {
        const rows = await $$('[data-testid^="sgds-doc-"]');
        for (const row of rows) {
          if ((await row.getText()).includes('sgds-upload.txt')) return true;
        }
        return false;
      },
      { timeout: 20000, timeoutMsg: 'uploaded file did not appear' },
    );
  });

  it('creates a folder without leaving the page', async () => {
    await clickTestId('sgds-new-folder');
    const input = await expectTestId('sgds-modal-input');
    await input.setValue('E2E folder');
    await clickTestId('sgds-modal-confirm');
    await browser.waitUntil(
      async () => {
        const folders = await $$('[data-testid^="sgds-folder-fld_"]');
        for (const row of folders) {
          if ((await row.getText()).includes('E2E folder')) return true;
        }
        return false;
      },
      { timeout: 15000, timeoutMsg: 'new folder did not appear' },
    );
  });

  it('opens a discussion and posts a reply', async () => {
    await clickTestId('sgds-tab-threads');
    await expectTestId('sgds-threads');
    await clickTestId('sgds-thread-row-thr_welcome');
    const detail = await expectTestId('sgds-thread-detail');
    await browser.waitUntil(
      async () => (await detail.getText()).includes('Welcome to the lab server'),
      { timeout: 15000, timeoutMsg: 'thread detail did not load' },
    );
    const reply = await expectTestId('sgds-reply');
    await reply.setValue('Reply from the Document Server E2E.');
    await clickTestId('sgds-reply-submit');
    await browser.waitUntil(
      async () => (await detail.getText()).includes('Reply from the Document Server E2E.'),
      { timeout: 15000, timeoutMsg: 'reply did not appear' },
    );
  });

  it('keeps the three-column file layout inside the viewport', async () => {
    await clickTestId('sgds-tab-files');
    const layout = await browser.execute(() => {
      const tree = document.querySelector('.sgds-tree')?.getBoundingClientRect();
      const list = document.querySelector('.sgds-list')?.getBoundingClientRect();
      const inspector = document.querySelector('.sgds-inspector')?.getBoundingClientRect();
      const page = document.querySelector('.docs-page');
      return {
        overflow: page ? page.scrollWidth - page.clientWidth : 0,
        tree: tree ? { left: tree.left, right: tree.right, width: tree.width } : null,
        list: list ? { left: list.left, right: list.right, width: list.width } : null,
        inspector: inspector ? { left: inspector.left, right: inspector.right, width: inspector.width } : null,
        innerWidth: window.innerWidth,
      };
    });
    expect(layout.overflow).toBeLessThanOrEqual(1);
    expect(layout.tree.width).toBeGreaterThan(150);
    expect(layout.list.width).toBeGreaterThan(200);
    expect(layout.inspector.width).toBeGreaterThan(280);
    expect(layout.list.left).toBeGreaterThanOrEqual(layout.tree.right - 1);
    expect(layout.inspector.left).toBeGreaterThanOrEqual(layout.list.right - 1);
    expect(layout.inspector.right).toBeLessThanOrEqual(layout.innerWidth + 1);
  });

  it('deletes the uploaded file', async () => {
    const rows = await $$('[data-testid^="sgds-doc-"]');
    for (const row of rows) {
      if ((await row.getText()).includes('sgds-upload.txt')) {
        await row.click();
        break;
      }
    }
    await clickTestId('sgds-delete');
    await browser.waitUntil(
      async () => {
        const all = await $$('[data-testid^="sgds-doc-"]');
        for (const row of all) {
          if ((await row.getText()).includes('sgds-upload.txt')) return false;
        }
        return true;
      },
      { timeout: 15000, timeoutMsg: 'uploaded file was not deleted' },
    );
  });
});