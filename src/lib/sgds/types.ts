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