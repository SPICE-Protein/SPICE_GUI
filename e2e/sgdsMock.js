// Local SGDS stand-in for the desktop E2E. The app reaches it through the
// Rust binary HTTP bridge, so the test exercises the real client, multipart
// upload, locks and ETags without a live lab server.
import http from 'node:http';

export const SGDS_MOCK_PORT = Number(process.env.SGDS_MOCK_PORT || 43120);
export const SGDS_MOCK_URL = `http://127.0.0.1:${SGDS_MOCK_PORT}`;
export const SGDS_MOCK_TOKEN = 'sgds_e2e';

const LIBRARY = {
  id: 'lib_e2e',
  name: 'E2E Lab',
  description: 'E2E library',
  role: 'owner',
  created_by: 'usr_e2e',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  member_count: 1,
  document_count: 2,
};

const user = { id: 'usr_e2e', username: 'e2e', display_name: 'E2E Admin' };

let folders;
let documents;
let threads;
let categories;

function resetState() {
  folders = [
    {
      id: 'fld_projects',
      library_id: LIBRARY.id,
      parent_id: null,
      name: 'Projects',
      created_by: user.id,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
      document_count: 1,
      child_count: 0,
    },
    {
      id: 'fld_protocols',
      library_id: LIBRARY.id,
      parent_id: null,
      name: 'Protocols',
      created_by: user.id,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
      document_count: 0,
      child_count: 0,
    },
  ];
  documents = [
    makeDocument({
      id: 'doc_welcome',
      name: 'Welcome notes.txt',
      mime: 'text/plain',
      bytes: Buffer.from('Initial lab note.\n'),
      folder_id: 'fld_projects',
      note: 'Start here',
    }),
    makeDocument({
      id: 'doc_readme',
      name: 'Read me first.md',
      mime: 'text/markdown',
      bytes: Buffer.from('# E2E document\n\nRoot-level file.\n'),
      folder_id: null,
      note: '',
    }),
  ];
  categories = [
    {
      id: 'cat_general',
      library_id: LIBRARY.id,
      name: 'General',
      position: 0,
      created_at: '2026-01-01T00:00:00Z',
    },
  ];
  const thread = makeThread({
    id: 'thr_welcome',
    title: 'Welcome to the lab server',
    body: 'This thread is a place for questions and experiment notes.',
  });
  threads = [thread];
}

function makeDocument({ id, name, mime, bytes, folder_id, note }) {
  return {
    id,
    library_id: LIBRARY.id,
    folder_id,
    name,
    kind: 'document',
    mime,
    size: bytes.length,
    sha256: 'sha256:e2e',
    version: 1,
    note,
    created_by: user.id,
    created_by_name: user.display_name,
    updated_by: user.id,
    updated_by_name: user.display_name,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    deleted_at: null,
    lock: null,
    _bytes: bytes,
    _versions: [
      {
        id: `${id}_v1`,
        version: 1,
        sha256: 'sha256:e2e',
        size: bytes.length,
        mime,
        note,
        created_by: user.id,
        created_by_name: user.display_name,
        created_at: '2026-01-01T00:00:00Z',
      },
    ],
  };
}

function makeThread({ id, title, body }) {
  return {
    id,
    library_id: LIBRARY.id,
    category_id: null,
    category_name: '',
    title,
    author: { id: user.id, display_name: user.display_name },
    pinned: false,
    locked: false,
    solved: false,
    post_count: 1,
    unread: 0,
    last_post_author: user.display_name,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    last_post_at: '2026-01-01T00:00:00Z',
    _posts: [
      {
        id: `${id}_p1`,
        thread_id: id,
        parent_id: null,
        author: { id: user.id, display_name: user.display_name },
        body_md: body,
        deleted: false,
        created_at: '2026-01-01T00:00:00Z',
        edited_at: null,
        attachments: [],
      },
    ],
  };
}

function publicDocument(doc) {
  const { _bytes, _versions, _lockHeader, ...rest } = doc;
  return rest;
}

function publicThread(thread) {
  const { _posts, ...rest } = thread;
  return rest;
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, {
    'content-type': 'application/json',
    'access-control-allow-origin': '*',
    'access-control-allow-headers': '*',
    'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    ...headers,
  });
  res.end(JSON.stringify(body));
}

function sendBytes(res, status, bytes, headers = {}) {
  res.writeHead(status, {
    'content-type': 'application/octet-stream',
    'access-control-allow-origin': '*',
    ...headers,
  });
  res.end(bytes);
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
  });
}

function parseMultipart(buffer, contentType) {
  const match = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType || '');
  if (!match) return { fields: {}, file: null };
  const boundary = `--${match[1] || match[2]}`;
  const parts = buffer.toString('latin1').split(boundary);
  const fields = {};
  let file = null;
  for (const part of parts) {
    const clean = part.replace(/^\r\n/, '').replace(/\r\n$/, '');
    if (!clean || clean === '--') continue;
    const split = clean.indexOf('\r\n\r\n');
    if (split < 0) continue;
    const head = clean.slice(0, split);
    let content = clean.slice(split + 4);
    if (content.endsWith('\r\n')) content = content.slice(0, -2);
    const name = /name="([^"]+)"/i.exec(head)?.[1];
    if (!name) continue;
    const filename = /filename="([^"]*)"/i.exec(head)?.[1];
    const bytes = Buffer.from(content, 'latin1');
    if (filename !== undefined) file = { field: name, filename, bytes };
    else fields[name] = bytes.toString('utf8');
  }
  return { fields, file };
}

function findDocument(id) {
  return documents.find((doc) => doc.id === id && !doc.deleted_at);
}

function findThread(id) {
  return threads.find((thread) => thread.id === id);
}

function folderPayload(folder) {
  return {
    ...folder,
    document_count: documents.filter((doc) => doc.folder_id === folder.id && !doc.deleted_at).length,
    child_count: folders.filter((row) => row.parent_id === folder.id).length,
  };
}

function treePayload() {
  const nodes = new Map(
    folders.map((folder) => [folder.id, { ...folderPayload(folder), children: [], documents: [] }]),
  );
  const roots = [];
  for (const folder of folders) {
    const node = nodes.get(folder.id);
    if (folder.parent_id && nodes.has(folder.parent_id)) nodes.get(folder.parent_id).children.push(node);
    else roots.push(node);
  }
  const rootDocuments = [];
  for (const doc of documents.filter((row) => !row.deleted_at)) {
    const payload = publicDocument(doc);
    if (doc.folder_id && nodes.has(doc.folder_id)) nodes.get(doc.folder_id).documents.push(payload);
    else rootDocuments.push(payload);
  }
  return { library_id: LIBRARY.id, folders: roots, documents: rootDocuments };
}

function acquireLock(doc) {
  const secret = 'e2e-secret';
  const lock = {
    id: 'lock_e2e',
    document_id: doc.id,
    user,
    created_at: new Date().toISOString(),
    heartbeat_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + 180_000).toISOString(),
  };
  doc.lock = lock;
  doc._lockHeader = `lock_e2e:${secret}`;
  return doc._lockHeader;
}

async function route(req, res) {
  const url = new URL(req.url || '/', SGDS_MOCK_URL);
  const path = url.pathname;
  const auth = req.headers.authorization || '';
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'access-control-allow-origin': '*',
      'access-control-allow-headers': '*',
      'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    });
    res.end();
    return;
  }
  if (auth !== `Bearer ${SGDS_MOCK_TOKEN}`) {
    send(res, 401, { detail: 'missing or invalid token' });
    return;
  }

  if (req.method === 'GET' && path === '/api/server') {
    send(res, 200, {
      version: '0.1.0-e2e',
      lab_name: 'E2E Lab',
      server_name: 'SPICE GUI Document Server',
      description: '',
      accent_color: '#2563eb',
      setup_required: false,
      registration: { mode: 'invite', invite_required: true, open: false },
    });
    return;
  }

  if (req.method === 'GET' && path === '/api/libraries') {
    send(res, 200, { libraries: [{ ...LIBRARY, document_count: documents.filter((doc) => !doc.deleted_at).length }] });
    return;
  }

  if (req.method === 'GET' && path === `/api/libraries/${LIBRARY.id}/tree`) {
    send(res, 200, treePayload());
    return;
  }

  if (req.method === 'GET' && path === `/api/libraries/${LIBRARY.id}/folders`) {
    send(res, 200, { folders: folders.map(folderPayload) });
    return;
  }

  if (req.method === 'POST' && path === `/api/libraries/${LIBRARY.id}/folders`) {
    const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
    const folder = {
      id: `fld_${Date.now()}`,
      library_id: LIBRARY.id,
      parent_id: body.parent_id ?? null,
      name: body.name,
      created_by: user.id,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    folders.push(folder);
    send(res, 200, { folder });
    return;
  }

  if (path === `/api/libraries/${LIBRARY.id}/documents` && req.method === 'GET') {
    const folderId = url.searchParams.get('folder_id');
    const query = (url.searchParams.get('q') || '').toLowerCase();
    let rows = documents.filter((doc) => !doc.deleted_at);
    if (folderId === 'root') rows = rows.filter((doc) => !doc.folder_id);
    else if (folderId) rows = rows.filter((doc) => doc.folder_id === folderId);
    if (query) rows = rows.filter((doc) => doc.name.toLowerCase().includes(query));
    rows.sort((a, b) => a.name.localeCompare(b.name));
    send(res, 200, { documents: rows.map(publicDocument), total: rows.length, limit: 500, offset: 0 });
    return;
  }

  if (path === `/api/libraries/${LIBRARY.id}/documents` && req.method === 'POST') {
    const body = await readBody(req);
    const { fields, file } = parseMultipart(body, req.headers['content-type']);
    if (!file) {
      send(res, 400, { detail: 'file is required' });
      return;
    }
    const doc = makeDocument({
      id: `doc_${Date.now()}`,
      name: fields.name || file.filename || 'file',
      mime: 'application/octet-stream',
      bytes: file.bytes,
      folder_id: fields.folder_id || null,
      note: fields.note || '',
    });
    const ext = doc.name.split('.').pop()?.toLowerCase();
    if (ext === 'txt') doc.mime = 'text/plain';
    if (ext === 'md') doc.mime = 'text/markdown';
    if (ext === 'csv') doc.mime = 'text/csv';
    documents.push(doc);
    send(res, 200, { document: publicDocument(doc) });
    return;
  }

  let match = /^\/api\/documents\/([^/]+)$/.exec(path);
  if (match) {
    const doc = findDocument(match[1]);
    if (!doc) {
      send(res, 404, { detail: 'document not found' });
      return;
    }
    if (req.method === 'GET') {
      send(res, 200, { document: publicDocument(doc), role: 'owner' });
      return;
    }
    if (req.method === 'PATCH') {
      const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
      if (body.name !== undefined) doc.name = body.name;
      if (body.note !== undefined) doc.note = body.note;
      if ('folder_id' in body) doc.folder_id = body.folder_id;
      doc.updated_at = new Date().toISOString();
      send(res, 200, { document: publicDocument(doc) });
      return;
    }
    if (req.method === 'DELETE') {
      doc.deleted_at = new Date().toISOString();
      doc.lock = null;
      send(res, 200, { ok: true });
      return;
    }
  }

  match = /^\/api\/documents\/([^/]+)\/content$/.exec(path);
  if (match) {
    const doc = findDocument(match[1]);
    if (!doc) {
      send(res, 404, { detail: 'document not found' });
      return;
    }
    if (req.method === 'GET') {
      sendBytes(res, 200, doc._bytes, {
        'content-type': doc.mime,
        'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(doc.name)}`,
        etag: `"${doc.version}"`,
      });
      return;
    }
    if (req.method === 'PUT') {
      if (!doc._lockHeader || req.headers['x-sgds-lock'] !== doc._lockHeader) {
        send(res, 428, { detail: 'missing X-SGDS-Lock header' });
        return;
      }
      if (req.headers['if-match'] !== `"${doc.version}"`) {
        send(res, 412, { message: 'document changed', version: doc.version });
        return;
      }
      const bytes = await readBody(req);
      doc._bytes = bytes;
      doc.size = bytes.length;
      doc.version += 1;
      doc.updated_at = new Date().toISOString();
      doc._versions.push({
        id: `${doc.id}_v${doc.version}`,
        version: doc.version,
        sha256: 'sha256:e2e',
        size: bytes.length,
        mime: doc.mime,
        note: '',
        created_by: user.id,
        created_by_name: user.display_name,
        created_at: new Date().toISOString(),
      });
      send(res, 200, { document: publicDocument(doc) });
      return;
    }
  }

  match = /^\/api\/documents\/([^/]+)\/versions$/.exec(path);
  if (match && req.method === 'GET') {
    const doc = findDocument(match[1]);
    if (!doc) {
      send(res, 404, { detail: 'document not found' });
      return;
    }
    send(res, 200, { versions: doc._versions });
    return;
  }

  match = /^\/api\/documents\/([^/]+)\/lock$/.exec(path);
  if (match) {
    const doc = findDocument(match[1]);
    if (!doc) {
      send(res, 404, { detail: 'document not found' });
      return;
    }
    if (req.method === 'GET') {
      send(res, 200, { lock: doc.lock });
      return;
    }
    if (req.method === 'POST') {
      const header = acquireLock(doc);
      send(res, 200, { lock: doc.lock, secret: 'e2e-secret', lock_header: header });
      return;
    }
    if (req.method === 'DELETE') {
      doc.lock = null;
      doc._lockHeader = null;
      send(res, 200, { ok: true, released: true });
      return;
    }
  }

  match = /^\/api\/documents\/([^/]+)\/lock\/heartbeat$/.exec(path);
  if (match && req.method === 'POST') {
    const doc = findDocument(match[1]);
    if (!doc || req.headers['x-sgds-lock'] !== doc._lockHeader) {
      send(res, 404, { detail: 'lock not found' });
      return;
    }
    send(res, 200, { lock: doc.lock });
    return;
  }

  if (req.method === 'GET' && path === `/api/libraries/${LIBRARY.id}/thread-categories`) {
    send(res, 200, {
      categories: categories.map((category) => ({
        ...category,
        thread_count: threads.filter((thread) => thread.category_id === category.id).length,
      })),
    });
    return;
  }

  if (req.method === 'GET' && path === `/api/libraries/${LIBRARY.id}/threads`) {
    const query = (url.searchParams.get('q') || '').toLowerCase();
    const rows = threads
      .filter((thread) => !query || thread.title.toLowerCase().includes(query))
      .map(publicThread);
    send(res, 200, { threads: rows, total: rows.length, limit: 200, offset: 0 });
    return;
  }

  if (req.method === 'POST' && path === `/api/libraries/${LIBRARY.id}/threads`) {
    const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
    const thread = makeThread({
      id: `thr_${Date.now()}`,
      title: body.title,
      body: body.body_md,
    });
    thread.category_id = body.category_id || null;
    thread.category_name = categories.find((category) => category.id === thread.category_id)?.name || '';
    threads.unshift(thread);
    send(res, 200, {
      thread: publicThread(thread),
      post: thread._posts[0],
    });
    return;
  }

  match = /^\/api\/threads\/([^/]+)$/.exec(path);
  if (match) {
    const thread = findThread(match[1]);
    if (!thread) {
      send(res, 404, { detail: 'thread not found' });
      return;
    }
    if (req.method === 'GET') {
      thread.unread = 0;
      send(res, 200, { thread: publicThread(thread), posts: thread._posts, role: 'owner' });
      return;
    }
    if (req.method === 'PATCH') {
      const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
      if (body.solved !== undefined) thread.solved = body.solved;
      if (body.title !== undefined) thread.title = body.title;
      send(res, 200, { thread: publicThread(thread) });
      return;
    }
  }

  match = /^\/api\/threads\/([^/]+)\/posts$/.exec(path);
  if (match && req.method === 'POST') {
    const thread = findThread(match[1]);
    if (!thread) {
      send(res, 404, { detail: 'thread not found' });
      return;
    }
    const body = JSON.parse((await readBody(req)).toString('utf8') || '{}');
    const post = {
      id: `${thread.id}_p${thread._posts.length + 1}`,
      thread_id: thread.id,
      parent_id: null,
      author: { id: user.id, display_name: user.display_name },
      body_md: body.body_md,
      deleted: false,
      created_at: new Date().toISOString(),
      edited_at: null,
      attachments: [],
    };
    thread._posts.push(post);
    thread.post_count += 1;
    thread.last_post_at = post.created_at;
    send(res, 200, { post, post_count: thread.post_count });
    return;
  }

  match = /^\/api\/threads\/([^/]+)\/read$/.exec(path);
  if (match && req.method === 'POST') {
    const thread = findThread(match[1]);
    if (!thread) {
      send(res, 404, { detail: 'thread not found' });
      return;
    }
    thread.unread = 0;
    send(res, 200, { ok: true, unread: 0, last_read_at: new Date().toISOString() });
    return;
  }

  send(res, 404, { detail: 'not found' });
}

export async function startSgdsMock() {
  resetState();
  const server = http.createServer((req, res) => {
    route(req, res).catch((error) => send(res, 500, { detail: String(error) }));
  });
  await new Promise((resolve) => server.listen(SGDS_MOCK_PORT, '127.0.0.1', resolve));
  return server;
}

export async function stopSgdsMock(server) {
  if (!server) return;
  await new Promise((resolve) => server.close(resolve));
}