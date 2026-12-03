// Response shapes for the SPICE GUI Document Server (SGDS) API.
// Field names mirror the FastAPI serializers; timestamps are UTC ISO strings.

export interface SgdsRegistration {
  mode: 'invite' | 'open' | 'closed';
  invite_required: boolean;
  open: boolean;
}

export interface SgdsServerInfo {
  version: string;
  lab_name: string;
  server_name: string;
  description: string;
  accent_color: string;
  setup_required: boolean;
  registration: SgdsRegistration;
}

export interface SgdsUserBrief {
  id: string;
  username?: string;
  display_name: string;
}

/** `/api/auth/me` — the account behind the current token. */
export interface SgdsMe {
  user: SgdsUserBrief & {
    role?: 'admin' | 'user';
    disabled?: boolean;
    orcid?: string | null;
    created_at?: string | null;
    last_login_at?: string | null;
  };
  auth?: 'session' | 'token';
  scopes?: string[];
  token_id?: string | null;
}

export interface SgdsLibrary {
  id: string;
  name: string;
  description: string;
  role: 'owner' | 'editor' | 'viewer';
  created_by: string;
  created_at: string;
  updated_at: string;
  member_count?: number;
  document_count?: number;
  counts?: {
    members: number;
    documents: number;
    folders: number;
    threads: number;
    boards: number;
    inventory?: number;
  };
}

export interface SgdsLock {
  id: string;
  document_id: string;
  user: SgdsUserBrief | null;
  created_at: string;
  heartbeat_at: string;
  expires_at: string;
}

export interface SgdsDocument {
  id: string;
  library_id: string;
  folder_id: string | null;
  name: string;
  kind: string;
  mime: string;
  size: number;
  sha256: string;
  version: number;
  note: string;
  created_by: string;
  created_by_name: string;
  updated_by: string;
  updated_by_name: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  lock: SgdsLock | null;
}

export interface SgdsFolder {
  id: string;
  library_id: string;
  parent_id: string | null;
  name: string;
  created_by: string;
  created_at: string;
  updated_at: string;
  document_count?: number;
  child_count?: number;
  children?: SgdsFolder[];
  documents?: SgdsDocument[];
}

export interface SgdsFolderTree {
  library_id: string;
  folders: SgdsFolder[];
  documents: SgdsDocument[];
}

export interface SgdsDocumentVersion {
  id: string;
  version: number;
  sha256: string;
  size: number;
  mime: string;
  note: string;
  created_by: string;
  created_by_name: string;
  created_at: string;
}

export interface SgdsThreadCategory {
  id: string;
  library_id: string;
  name: string;
  position: number;
  thread_count: number;
  created_at: string;
}

export interface SgdsThread {
  id: string;
  library_id: string;
  category_id: string | null;
  category_name: string;
  title: string;
  author: SgdsUserBrief;
  pinned: boolean;
  locked: boolean;
  solved: boolean;
  post_count: number;
  unread: number;
  last_post_author: string;
  created_at: string;
  updated_at: string;
  last_post_at: string;
}

export interface SgdsPost {
  id: string;
  thread_id: string;
  parent_id: string | null;
  author: SgdsUserBrief;
  body_md: string;
  deleted: boolean;
  created_at: string;
  edited_at: string | null;
  attachments: Array<{
    id: string;
    name: string;
    kind: string;
    mime: string;
    size: number;
    version: number;
    updated_at: string;
  }>;
}

export interface SgdsThreadDetail {
  thread: SgdsThread;
  posts: SgdsPost[];
  role: 'owner' | 'editor' | 'viewer';
}

export interface SgdsContent {
  bytes: Uint8Array;
  contentType: string;
  contentDisposition: string;
  etag: string;
}

export interface SgdsUploadInput {
  name: string;
  mime: string;
  bytes: Uint8Array;
  folderId?: string | null;
  note?: string;
}

export interface SgdsBoardColumn {
  id: string;
  name: string;
  color: string;
  wip_limit: number | null;
  dod: string;
  done: boolean;
}

export interface SgdsBoard {
  id: string;
  library_id: string;
  name: string;
  columns: SgdsBoardColumn[];
  swimlane: 'none' | 'priority' | 'assignee';
  task_count: number;
  created_by: string;
  created_by_name?: string;
  created_at: string;
  updated_at: string;
}

export interface SgdsTask {
  id: string;
  board_id: string;
  column_id: string;
  position: number;
  title: string;
  description: string;
  priority: 'low' | 'normal' | 'high' | 'urgent';
  labels: string[];
  assignee: { id: string; display_name: string } | null;
  start_date: string | null;
  due_date: string | null;
  links: Record<string, string>;
  checklist: Array<{ id: string; text: string; done: boolean }>;
  rev: number;
  archived: boolean;
  comment_count: number;
  created_by: string;
  created_by_name: string;
  updated_by: string;
  updated_by_name: string;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

export interface SgdsBoardDetail {
  board: SgdsBoard;
  tasks: SgdsTask[];
  role: 'owner' | 'editor' | 'viewer';
}

export interface SgdsTaskComment {
  id: string;
  task_id: string;
  author: SgdsUserBrief;
  body: string;
  deleted: boolean;
  created_at: string;
  edited_at: string | null;
}

export type SgdsInventoryKind = 'strain' | 'plasmid' | 'primer' | 'reagent' | 'sample';
export type SgdsInventoryStatus = 'available' | 'low' | 'depleted' | 'quarantine' | 'archived';
export type SgdsInventoryQc = 'untested' | 'passed' | 'failed';

export interface SgdsInventoryItem {
  id: string;
  library_id: string;
  kind: SgdsInventoryKind;
  name: string;
  alias: string;
  description: string;
  organism: string;
  genotype: string;
  sequence: string;
  concentration: number | null;
  concentration_unit: string;
  quantity: number;
  quantity_unit: string;
  location: { freezer?: string; rack?: string; box?: string; position?: string };
  status: SgdsInventoryStatus;
  qc: SgdsInventoryQc;
  tags: string[];
  parent_ids: string[];
  project_id: string;
  doc_id: string;
  created_by: string;
  updated_by: string;
  created_at: string;
  updated_at: string;
}

export interface SgdsInventoryInput {
  id?: string;
  kind: SgdsInventoryKind;
  name: string;
  alias?: string;
  description?: string;
  organism?: string;
  genotype?: string;
  sequence?: string;
  concentration?: number | null;
  concentration_unit?: string;
  quantity?: number;
  quantity_unit?: string;
  location?: { freezer?: string; rack?: string; box?: string; position?: string };
  status?: SgdsInventoryStatus;
  qc?: SgdsInventoryQc;
  tags?: string[];
  parent_ids?: string[];
  project_id?: string;
  doc_id?: string;
}
