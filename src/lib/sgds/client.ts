// HTTP client for SPICE GUI Document Server.
//
// The packaged app cannot fetch a self-hosted server that has no CORS entry
// for the webview, so requests go through the Rust bridge. Browser dev uses
// fetch and relies on the server's configured CORS origins.
import { invoke } from '@tauri-apps/api/core';
import { isTauri } from '$lib/backend/api';
import { base64ToBytes, bytesToBase64 } from '$lib/tools/shared/canvas';
import type {
  SgdsBoard,
  SgdsBoardDetail,
  SgdsContent,
  SgdsDocument,
  SgdsDocumentVersion,
  SgdsFolder,
  SgdsFolderTree,
  SgdsInventoryInput,
  SgdsInventoryItem,
  SgdsLibrary,
  SgdsLock,
  SgdsMe,
  SgdsPost,
  SgdsServerInfo,
  SgdsTask,
  SgdsTaskComment,
  SgdsThread,
  SgdsThreadCategory,
  SgdsThreadDetail,
  SgdsUploadInput,
} from './types';

export class SgdsApiError extends Error {
  readonly status: number;
  readonly detail: unknown;

  constructor(status: number, message: string, detail?: unknown) {
    super(message);
    this.name = 'SgdsApiError';
    this.status = status;
    this.detail = detail;
  }
}

interface RawResponse {
  status: number;
  bytes: Uint8Array;
  contentType: string;
  contentDisposition: string;
  etag: string;
}

interface RequestOptions {
  body?: Uint8Array;
  headers?: Record<string, string>;
}

export function normalizeSgdsBaseUrl(raw: string): string {
  let value = raw.trim().replace(/\/+$/, '');
  if (!value) return '';
  if (!/^https?:\/\//i.test(value)) value = `http://${value}`;
  value = value.replace(/\/api$/i, '');
  return value;
}

export function sgdsDocumentPath(documentId: string): string {
  return `/documents/${encodeURIComponent(documentId)}`;
}

function errorMessage(status: number, bytes: Uint8Array): { message: string; detail: unknown } {
  const text = new TextDecoder().decode(bytes);
  let detail: unknown = text;
  try {
    const parsed = JSON.parse(text) as { detail?: unknown; message?: unknown };
    detail = parsed.detail ?? parsed.message ?? parsed;
  } catch {
    // A proxy or the SPA fallback answered with HTML; keep a short excerpt.
  }
  let message = '';
  if (typeof detail === 'string') message = detail;
  else if (detail && typeof detail === 'object') {
    const object = detail as Record<string, unknown>;
    message = typeof object.message === 'string' ? object.message : JSON.stringify(detail);
  }
  if (!message) message = text.slice(0, 200) || `request failed (${status})`;
  return { message, detail };
}

export class SgdsClient {
  readonly baseUrl: string;
  readonly token: string;

  constructor(baseUrl: string, token: string) {
    this.baseUrl = normalizeSgdsBaseUrl(baseUrl);
    this.token = token.trim();
  }

  private url(path: string): string {
    return `${this.baseUrl}/api/${path.replace(/^\//, '')}`;
  }

  private async raw(method: string, path: string, options: RequestOptions = {}): Promise<RawResponse> {
    if (!this.baseUrl) throw new SgdsApiError(0, 'server URL is empty');
    const url = this.url(path);
    const headers: Record<string, string> = { Accept: 'application/json, */*', ...options.headers };
    if (this.token) headers.Authorization = `Bearer ${this.token}`;

    if (isTauri()) {
      const out = await invoke<{
        status: number;
        bodyBase64: string;
        contentType: string;
        contentDisposition: string;
        etag: string;
      }>('http_request_binary', {
        method,
        url,
        headers,
        bodyBase64: options.body ? bytesToBase64(options.body) : null,
      });
      return {
        status: out.status,
        bytes: out.bodyBase64 ? base64ToBytes(out.bodyBase64) : new Uint8Array(),
        contentType: out.contentType || '',
        contentDisposition: out.contentDisposition || '',
        etag: out.etag || '',
      };
    }

    const response = await fetch(url, {
      method,
      headers,
      body: options.body ? (options.body.slice().buffer as ArrayBuffer) : undefined,
    });
    return {
      status: response.status,
      bytes: new Uint8Array(await response.arrayBuffer()),
      contentType: response.headers.get('content-type') || '',
      contentDisposition: response.headers.get('content-disposition') || '',
      etag: response.headers.get('etag') || '',
    };
  }

  private async json<T>(method: string, path: string, payload?: unknown, headers?: Record<string, string>): Promise<T> {
    const init: RequestOptions = { headers: { ...headers } };
    if (payload !== undefined) {
      init.body = new TextEncoder().encode(JSON.stringify(payload));
      init.headers!['Content-Type'] = 'application/json';
    }
    const response = await this.raw(method, path, init);
    if (response.status >= 400) {
      const { message, detail } = errorMessage(response.status, response.bytes);
      throw new SgdsApiError(response.status, message, detail);
    }
    if (!response.bytes.length) return undefined as T;
    return JSON.parse(new TextDecoder().decode(response.bytes)) as T;
  }

  serverInfo(): Promise<SgdsServerInfo> {
    return this.json<SgdsServerInfo>('GET', '/server');
  }

  /** Identity behind the token. The server includes the linked ORCID iD. */
  me(): Promise<SgdsMe> {
    return this.json<SgdsMe>('GET', '/auth/me');
  }

  updateMe(patch: { display_name?: string; orcid?: string | null }): Promise<{ user: SgdsMe['user'] }> {
    return this.json('PATCH', '/auth/me', patch);
  }

  async listLibraries(): Promise<SgdsLibrary[]> {
    const payload = await this.json<{ libraries: SgdsLibrary[] }>('GET', '/libraries');
    return payload.libraries ?? [];
  }

  async listFolders(libraryId: string): Promise<SgdsFolder[]> {
    const payload = await this.json<{ folders: SgdsFolder[] }>(
      'GET',
      `/libraries/${encodeURIComponent(libraryId)}/folders`,
    );
    return payload.folders ?? [];
  }

  tree(libraryId: string): Promise<SgdsFolderTree> {
    return this.json<SgdsFolderTree>('GET', `/libraries/${encodeURIComponent(libraryId)}/tree`);
  }

  async listDocuments(
    libraryId: string,
    options: {
      folderId?: string | null;
      query?: string;
      sort?: 'updated' | 'created' | 'name' | 'size';
      order?: 'asc' | 'desc';
      limit?: number;
      offset?: number;
    } = {},
  ): Promise<{ documents: SgdsDocument[]; total: number }> {
    const params = new URLSearchParams();
    if (options.folderId) params.set('folder_id', options.folderId);
    if (options.query) params.set('q', options.query);
    if (options.sort) params.set('sort', options.sort);
    if (options.order) params.set('order', options.order);
    if (options.limit !== undefined) params.set('limit', String(options.limit));
    if (options.offset !== undefined) params.set('offset', String(options.offset));
    const query = params.toString();
    return this.json<{ documents: SgdsDocument[]; total: number }>(
      'GET',
      `/libraries/${encodeURIComponent(libraryId)}/documents${query ? `?${query}` : ''}`,
    );
  }

  getDocument(documentId: string): Promise<{ document: SgdsDocument; role: string }> {
    return this.json('GET', sgdsDocumentPath(documentId));
  }

  async uploadDocument(libraryId: string, input: SgdsUploadInput): Promise<SgdsDocument> {
    const boundary = `----spice-sgds-${crypto.randomUUID()}`;
    const chunks: Uint8Array[] = [];
    const encoder = new TextEncoder();
    const field = (name: string, value: string) => {
      chunks.push(
        encoder.encode(
          `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
        ),
      );
    };
    const safeName = input.name.replace(/["\r\n]/g, '_');
    chunks.push(
      encoder.encode(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${safeName}"\r\nContent-Type: ${input.mime || 'application/octet-stream'}\r\n\r\n`,
      ),
    );
    chunks.push(input.bytes);
    chunks.push(encoder.encode('\r\n'));
    field('name', input.name);
    if (input.folderId) field('folder_id', input.folderId);
    field('note', input.note ?? '');
    chunks.push(encoder.encode(`--${boundary}--\r\n`));

    const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
    const body = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      body.set(chunk, offset);
      offset += chunk.length;
    }
    const response = await this.raw(
      'POST',
      `/libraries/${encodeURIComponent(libraryId)}/documents`,
      {
        body,
        headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
      },
    );
    if (response.status >= 400) {
      const { message, detail } = errorMessage(response.status, response.bytes);
      throw new SgdsApiError(response.status, message, detail);
    }
    const payload = JSON.parse(new TextDecoder().decode(response.bytes)) as {
      document: SgdsDocument;
    };
    return payload.document;
  }

  async updateDocument(
    documentId: string,
    patch: { name?: string; note?: string; folder_id?: string | null },
  ): Promise<SgdsDocument> {
    const payload = await this.json<{ document: SgdsDocument }>(
      'PATCH',
      sgdsDocumentPath(documentId),
      patch,
    );
    return payload.document;
  }

  deleteDocument(documentId: string): Promise<{ ok: boolean }> {
    return this.json('DELETE', sgdsDocumentPath(documentId));
  }

  async createFolder(
    libraryId: string,
    name: string,
    parentId: string | null,
  ): Promise<SgdsFolder> {
    const payload = await this.json<{ folder: SgdsFolder }>(
      'POST',
      `/libraries/${encodeURIComponent(libraryId)}/folders`,
      { name, parent_id: parentId },
    );
    return payload.folder;
  }

  updateFolder(folderId: string, patch: { name?: string; parent_id?: string | null }): Promise<{ folder: SgdsFolder }> {
    return this.json('PATCH', `/folders/${encodeURIComponent(folderId)}`, patch);
  }

  deleteFolder(folderId: string, recursive = false): Promise<{ ok: boolean }> {
    return this.json(
      'DELETE',
      `/folders/${encodeURIComponent(folderId)}${recursive ? '?recursive=true' : ''}`,
    );
  }

  async acquireLock(documentId: string, ttlSeconds?: number): Promise<{ lock: SgdsLock; lockHeader: string }> {
    const payload = await this.json<{ lock: SgdsLock; secret: string; lock_header: string }>(
      'POST',
      `${sgdsDocumentPath(documentId)}/lock`,
      ttlSeconds ? { ttl_seconds: ttlSeconds } : {},
    );
    return { lock: payload.lock, lockHeader: payload.lock_header };
  }

  getLock(documentId: string): Promise<{ lock: SgdsLock | null }> {
    return this.json('GET', `${sgdsDocumentPath(documentId)}/lock`);
  }

  heartbeatLock(documentId: string, lockHeader: string): Promise<{ lock: SgdsLock }> {
    return this.json('POST', `${sgdsDocumentPath(documentId)}/lock/heartbeat`, undefined, {
      'X-SGDS-Lock': lockHeader,
    });
  }

  releaseLock(documentId: string, lockHeader: string): Promise<{ ok: boolean; released: boolean }> {
    return this.json('DELETE', `${sgdsDocumentPath(documentId)}/lock`, undefined, {
      'X-SGDS-Lock': lockHeader,
    });
  }

  async downloadContent(documentId: string): Promise<SgdsContent> {
    const response = await this.raw('GET', `${sgdsDocumentPath(documentId)}/content`);
    if (response.status >= 400) {
      const { message, detail } = errorMessage(response.status, response.bytes);
      throw new SgdsApiError(response.status, message, detail);
    }
    return {
      bytes: response.bytes,
      contentType: response.contentType,
      contentDisposition: response.contentDisposition,
      etag: response.etag,
    };
  }

  async replaceContent(
    document: SgdsDocument,
    bytes: Uint8Array,
    mime: string,
    lockHeader: string,
    note?: string,
  ): Promise<SgdsDocument> {
    const headers: Record<string, string> = {
      'Content-Type': mime || 'application/octet-stream',
      'If-Match': `"${document.version}"`,
      'X-SGDS-Lock': lockHeader,
    };
    if (note) headers['X-SGDS-Note'] = note;
    const response = await this.raw('PUT', `${sgdsDocumentPath(document.id)}/content`, {
      body: bytes,
      headers,
    });
    if (response.status >= 400) {
      const { message, detail } = errorMessage(response.status, response.bytes);
      throw new SgdsApiError(response.status, message, detail);
    }
    const payload = JSON.parse(new TextDecoder().decode(response.bytes)) as { document: SgdsDocument };
    return payload.document;
  }

  async listVersions(documentId: string): Promise<SgdsDocumentVersion[]> {
    const payload = await this.json<{ versions: SgdsDocumentVersion[] }>(
      'GET',
      `${sgdsDocumentPath(documentId)}/versions`,
    );
    return payload.versions ?? [];
  }

  async downloadVersion(documentId: string, version: number): Promise<SgdsContent> {
    const response = await this.raw(
      'GET',
      `${sgdsDocumentPath(documentId)}/versions/${version}/content`,
    );
    if (response.status >= 400) {
      const { message, detail } = errorMessage(response.status, response.bytes);
      throw new SgdsApiError(response.status, message, detail);
    }
    return {
      bytes: response.bytes,
      contentType: response.contentType,
      contentDisposition: response.contentDisposition,
      etag: response.etag,
    };
  }

  async restoreVersion(
    document: SgdsDocument,
    version: number,
    lockHeader: string,
  ): Promise<SgdsDocument> {
    const payload = await this.json<{ document: SgdsDocument }>(
      'POST',
      `${sgdsDocumentPath(document.id)}/versions/${version}/restore`,
      undefined,
      {
        'If-Match': `"${document.version}"`,
        'X-SGDS-Lock': lockHeader,
      },
    );
    return payload.document;
  }

  async listCategories(libraryId: string): Promise<SgdsThreadCategory[]> {
    const payload = await this.json<{ categories: SgdsThreadCategory[] }>(
      'GET',
      `/libraries/${encodeURIComponent(libraryId)}/thread-categories`,
    );
    return payload.categories ?? [];
  }

  async listThreads(
    libraryId: string,
    options: { categoryId?: string; query?: string; limit?: number; offset?: number } = {},
  ): Promise<{ threads: SgdsThread[]; total: number }> {
    const params = new URLSearchParams();
    if (options.categoryId) params.set('category_id', options.categoryId);
    if (options.query) params.set('q', options.query);
    if (options.limit !== undefined) params.set('limit', String(options.limit));
    if (options.offset !== undefined) params.set('offset', String(options.offset));
    const query = params.toString();
    return this.json<{ threads: SgdsThread[]; total: number }>(
      'GET',
      `/libraries/${encodeURIComponent(libraryId)}/threads${query ? `?${query}` : ''}`,
    );
  }

  getThread(threadId: string): Promise<SgdsThreadDetail> {
    return this.json('GET', `/threads/${encodeURIComponent(threadId)}`);
  }

  async createThread(
    libraryId: string,
    input: { title: string; body_md: string; category_id?: string | null },
  ): Promise<{ thread: SgdsThread; post: SgdsPost }> {
    return this.json('POST', `/libraries/${encodeURIComponent(libraryId)}/threads`, input);
  }

  createPost(threadId: string, bodyMarkdown: string): Promise<{ post: SgdsPost; post_count: number }> {
    return this.json('POST', `/threads/${encodeURIComponent(threadId)}/posts`, {
      body_md: bodyMarkdown,
    });
  }

  markRead(threadId: string): Promise<{ ok: boolean; unread: number }> {
    return this.json('POST', `/threads/${encodeURIComponent(threadId)}/read`);
  }

  updateThread(threadId: string, patch: { title?: string; solved?: boolean; pinned?: boolean }): Promise<{ thread: SgdsThread }> {
    return this.json('PATCH', `/threads/${encodeURIComponent(threadId)}`, patch);
  }

  async listBoards(libraryId: string): Promise<SgdsBoard[]> {
    const payload = await this.json<{ boards: SgdsBoard[] }>(
      'GET',
      `/libraries/${encodeURIComponent(libraryId)}/boards`,
    );
    return payload.boards ?? [];
  }

  getBoard(boardId: string): Promise<SgdsBoardDetail> {
    return this.json('GET', `/boards/${encodeURIComponent(boardId)}`);
  }

  async createBoard(
    libraryId: string,
    input: { name: string; swimlane?: 'none' | 'priority' | 'assignee' },
  ): Promise<{ board: SgdsBoard }> {
    return this.json('POST', `/libraries/${encodeURIComponent(libraryId)}/boards`, input);
  }

  deleteBoard(boardId: string): Promise<{ ok: boolean }> {
    return this.json('DELETE', `/boards/${encodeURIComponent(boardId)}`);
  }

  createTask(
    boardId: string,
    input: {
      title: string;
      column_id: string;
      description?: string;
      priority?: SgdsTask['priority'];
      labels?: string[];
      due_date?: string | null;
    },
  ): Promise<{ task: SgdsTask }> {
    return this.json('POST', `/boards/${encodeURIComponent(boardId)}/tasks`, input);
  }

  updateTask(
    taskId: string,
    input: { rev: number; title?: string; description?: string; priority?: SgdsTask['priority']; labels?: string[] },
  ): Promise<{ task: SgdsTask }> {
    return this.json('PATCH', `/tasks/${encodeURIComponent(taskId)}`, input);
  }

  moveTask(
    taskId: string,
    input: { rev: number; column_id: string; position?: number; force?: boolean },
  ): Promise<{ task: SgdsTask }> {
    return this.json('POST', `/tasks/${encodeURIComponent(taskId)}/move`, input);
  }

  deleteTask(taskId: string): Promise<{ ok: boolean }> {
    return this.json('DELETE', `/tasks/${encodeURIComponent(taskId)}`);
  }

  async listComments(taskId: string): Promise<SgdsTaskComment[]> {
    const payload = await this.json<{ comments: SgdsTaskComment[] }>(
      'GET',
      `/tasks/${encodeURIComponent(taskId)}/comments`,
    );
    return payload.comments ?? [];
  }

  createComment(taskId: string, body: string): Promise<{ comment: SgdsTaskComment }> {
    return this.json('POST', `/tasks/${encodeURIComponent(taskId)}/comments`, { body });
  }

  async listInventory(libraryId: string): Promise<SgdsInventoryItem[]> {
    const payload = await this.json<{ items: SgdsInventoryItem[] }>(
      'GET',
      `/libraries/${encodeURIComponent(libraryId)}/inventory`,
    );
    return payload.items ?? [];
  }

  createInventoryItem(
    libraryId: string,
    input: SgdsInventoryInput,
  ): Promise<{ item: SgdsInventoryItem }> {
    return this.json('POST', `/libraries/${encodeURIComponent(libraryId)}/inventory`, input);
  }

  updateInventoryItem(
    itemId: string,
    input: Partial<Omit<SgdsInventoryInput, 'id'>>,
  ): Promise<{ item: SgdsInventoryItem }> {
    return this.json('PATCH', `/inventory/${encodeURIComponent(itemId)}`, input);
  }

  deleteInventoryItem(itemId: string): Promise<{ ok: boolean }> {
    return this.json('DELETE', `/inventory/${encodeURIComponent(itemId)}`);
  }

  importInventory(
    libraryId: string,
    items: SgdsInventoryInput[],
  ): Promise<{ items: SgdsInventoryItem[]; count: number }> {
    return this.json('POST', `/libraries/${encodeURIComponent(libraryId)}/inventory/import`, { items });
  }
}