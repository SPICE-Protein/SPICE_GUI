import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Browser transport: the desktop branch calls into Tauri. Stubbing isTauri
// keeps these tests on fetch.
vi.mock('$lib/backend/api', () => ({ isTauri: () => false }));

import { SgdsClient, normalizeSgdsBaseUrl } from '$lib/sgds/client';

const base = 'http://100.81.107.106:8000';
const token = 'sgds_e2e';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn(async () => json({}));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function request(): { url: string; init: RequestInit } {
  const [url, init] = fetchMock.mock.calls[0];
  return { url: String(url), init: init as RequestInit };
}

describe('SGDS URL normalization', () => {
  it('adds a scheme to a bare host and strips a trailing /api', () => {
    expect(normalizeSgdsBaseUrl('100.81.107.106:8000/api/')).toBe('http://100.81.107.106:8000');
  });

  it('keeps https and trims trailing slashes', () => {
    expect(normalizeSgdsBaseUrl('https://docs.lab.test//')).toBe('https://docs.lab.test');
  });
});

describe('SgdsClient requests', () => {
  it('reads server identity and sends the bearer token', async () => {
    fetchMock.mockResolvedValueOnce(json({ lab_name: 'SPICE Lab', version: '0.1.0' }));
    const info = await new SgdsClient(base, token).serverInfo();
    expect(info.lab_name).toBe('SPICE Lab');
    const { url, init } = request();
    expect(url).toBe(`${base}/api/server`);
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${token}`);
  });

  it('uploads a multipart body with the file bytes intact', async () => {
    fetchMock.mockResolvedValueOnce(json({ document: { id: 'doc_1', name: 'x.csv' } }, 200));
    const bytes = new TextEncoder().encode('a,b\n1,2\n');
    const doc = await new SgdsClient(base, token).uploadDocument('lib_1', {
      name: 'x.csv',
      mime: 'text/csv',
      bytes,
      folderId: 'fld_1',
      note: 'test',
    });
    expect(doc.id).toBe('doc_1');
    const { url, init } = request();
    expect(url).toBe(`${base}/api/libraries/lib_1/documents`);
    const body = new Uint8Array(init.body as ArrayBuffer);
    const text = new TextDecoder().decode(body);
    expect((init.headers as Record<string, string>)['Content-Type']).toMatch(/^multipart\/form-data; boundary=/);
    expect(text).toContain('name="folder_id"');
    expect(text).toContain('fld_1');
    expect(text).toContain('a,b\n1,2\n');
  });

  it('downloads raw bytes with document metadata', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(new Uint8Array([0, 1, 2, 255]), {
        status: 200,
        headers: {
          'content-type': 'application/octet-stream',
          'content-disposition': "attachment; filename*=UTF-8''sample.bin",
          etag: '"3"',
        },
      }),
    );
    const content = await new SgdsClient(base, token).downloadContent('doc_1');
    expect(Array.from(content.bytes)).toEqual([0, 1, 2, 255]);
    expect(content.etag).toBe('"3"');
    expect(content.contentDisposition).toContain('sample.bin');
  });

  it('sends the lock header and If-Match when replacing content', async () => {
    fetchMock.mockResolvedValueOnce(json({ document: { id: 'doc_1', version: 4 } }));
    await new SgdsClient(base, token).replaceContent(
      { id: 'doc_1', version: 3 } as never,
      new TextEncoder().encode('next'),
      'text/plain',
      'lock_1:secret',
    );
    const { url, init } = request();
    expect(url).toBe(`${base}/api/documents/doc_1/content`);
    expect(init.method).toBe('PUT');
    const headers = init.headers as Record<string, string>;
    expect(headers['If-Match']).toBe('"3"');
    expect(headers['X-SGDS-Lock']).toBe('lock_1:secret');
  });

  it('returns the lock header from acquire', async () => {
    fetchMock.mockResolvedValueOnce(
      json({
        lock: { id: 'lock_1', document_id: 'doc_1' },
        secret: 'secret',
        lock_header: 'lock_1:secret',
      }),
    );
    const acquired = await new SgdsClient(base, token).acquireLock('doc_1');
    expect(acquired.lockHeader).toBe('lock_1:secret');
  });

  it('surfaces a structured API error', async () => {
    fetchMock.mockResolvedValueOnce(
      json({ detail: { message: 'document is locked by another user' } }, 423),
    );
    await expect(new SgdsClient(base, token).acquireLock('doc_1')).rejects.toMatchObject({
      status: 423,
      message: 'document is locked by another user',
    });
  });
});