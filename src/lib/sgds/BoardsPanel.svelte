<script lang="ts">
  import {
    ChevronRight,
    FolderKanban,
    MessageSquare,
    Plus,
    RefreshCw,
    Send,
    Trash2,
    X,
  } from 'lucide-svelte';
  import { pushToast } from '$lib/ui/toast.svelte';
  import { getSgdsClient, sgdsState } from './store.svelte';
  import type {
    SgdsBoard,
    SgdsBoardDetail,
    SgdsTask,
    SgdsTaskComment,
  } from './types';
  import { formatSgdsDate } from './format';
  import { m } from './i18n';

  let boards = $state<SgdsBoard[]>([]);
  let detail = $state<SgdsBoardDetail | null>(null);
  let selectedId = $state<string | null>(null);
  let loading = $state(false);
  let boardLoading = $state(false);
  let busy = $state(false);
  let error = $state<string | null>(null);
  let activeLibraryId = '';

  let creatingBoard = $state(false);
  let newBoardName = $state('');

  let taskOpen = $state(false);
  let editingTask = $state<SgdsTask | null>(null);
  let taskColumn = $state('');
  let taskTitle = $state('');
  let taskDescription = $state('');
  let taskPriority = $state<SgdsTask['priority']>('normal');
  let taskLabels = $state('');
  let taskBusy = $state(false);
  let taskError = $state<string | null>(null);
  let comments = $state<SgdsTaskComment[]>([]);
  let commentBody = $state('');

  let draggingId = $state<string | null>(null);
  let dropColumn = $state<string | null>(null);

  const canEdit = $derived(detail ? detail.role !== 'viewer' : false);
  const tasksByColumn = $derived.by(() => {
    const map = new Map<string, SgdsTask[]>();
    for (const column of detail?.board.columns ?? []) map.set(column.id, []);
    for (const task of detail?.tasks ?? []) {
      const list = map.get(task.column_id) ?? [];
      list.push(task);
      map.set(task.column_id, list);
    }
    for (const list of map.values()) list.sort((a, b) => a.position - b.position);
    return map;
  });

  function report(errorValue: unknown, fallback: string): void {
    error = errorValue instanceof Error ? errorValue.message : String(errorValue);
    pushToast('error', fallback, error);
  }

  $effect(() => {
    const id = sgdsState.selectedLibraryId;
    if (!id || id === activeLibraryId) return;
    activeLibraryId = id;
    selectedId = null;
    detail = null;
    void loadBoards();
  });

  async function loadBoards(): Promise<void> {
    if (!activeLibraryId) return;
    loading = true;
    error = null;
    try {
      boards = await getSgdsClient().listBoards(activeLibraryId);
      if (selectedId && !boards.some((board) => board.id === selectedId)) {
        selectedId = null;
        detail = null;
      }
    } catch (errorValue) {
      report(errorValue, m.sgdsBoardLoadFailed());
    } finally {
      loading = false;
    }
  }

  async function openBoard(board: SgdsBoard): Promise<void> {
    selectedId = board.id;
    boardLoading = true;
    error = null;
    try {
      detail = await getSgdsClient().getBoard(board.id);
    } catch (errorValue) {
      report(errorValue, m.sgdsBoardLoadFailed());
    } finally {
      boardLoading = false;
    }
  }

  async function reloadBoard(): Promise<void> {
    if (!selectedId) return;
    const board = boards.find((row) => row.id === selectedId);
    if (board) await openBoard(board);
  }

  async function createBoard(): Promise<void> {
    if (!newBoardName.trim() || !activeLibraryId) return;
    busy = true;
    try {
      const created = await getSgdsClient().createBoard(activeLibraryId, { name: newBoardName.trim() });
      creatingBoard = false;
      newBoardName = '';
      await loadBoards();
      await openBoard(created.board);
    } catch (errorValue) {
      report(errorValue, m.sgdsBoardCreateFailed());
    } finally {
      busy = false;
    }
  }

  function openCreateTask(columnId: string): void {
    editingTask = null;
    taskColumn = columnId;
    taskTitle = '';
    taskDescription = '';
    taskPriority = 'normal';
    taskLabels = '';
    taskError = null;
    comments = [];
    commentBody = '';
    taskOpen = true;
  }

  async function openTask(task: SgdsTask): Promise<void> {
    editingTask = task;
    taskColumn = task.column_id;
    taskTitle = task.title;
    taskDescription = task.description;
    taskPriority = task.priority;
    taskLabels = task.labels.join(', ');
    taskError = null;
    comments = [];
    commentBody = '';
    taskOpen = true;
    try {
      comments = await getSgdsClient().listComments(task.id);
    } catch (errorValue) {
      taskError = errorValue instanceof Error ? errorValue.message : String(errorValue);
    }
  }

  async function saveTask(): Promise<void> {
    if (!detail || !taskTitle.trim()) return;
    taskBusy = true;
    taskError = null;
    try {
      const client = getSgdsClient();
      const labels = taskLabels
        .split(',')
        .map((label) => label.trim())
        .filter(Boolean);
      if (!editingTask) {
        await client.createTask(detail.board.id, {
          title: taskTitle.trim(),
          column_id: taskColumn,
          description: taskDescription,
          priority: taskPriority,
          labels,
        });
        pushToast('success', m.sgdsTaskCreated());
      } else {
        const updated = await client.updateTask(editingTask.id, {
          rev: editingTask.rev,
          title: taskTitle.trim(),
          description: taskDescription,
          priority: taskPriority,
          labels,
        });
        if (updated.task.column_id !== taskColumn) {
          await client.moveTask(updated.task.id, { rev: updated.task.rev, column_id: taskColumn });
        }
        pushToast('success', m.sgdsTaskSaved());
      }
      taskOpen = false;
      await reloadBoard();
      await loadBoards();
    } catch (errorValue) {
      taskError = errorValue instanceof Error ? errorValue.message : String(errorValue);
    } finally {
      taskBusy = false;
    }
  }

  async function deleteTask(): Promise<void> {
    if (!editingTask) return;
    taskBusy = true;
    try {
      await getSgdsClient().deleteTask(editingTask.id);
      taskOpen = false;
      pushToast('success', m.sgdsTaskDeleted());
      await reloadBoard();
      await loadBoards();
    } catch (errorValue) {
      taskError = errorValue instanceof Error ? errorValue.message : String(errorValue);
    } finally {
      taskBusy = false;
    }
  }

  async function postComment(): Promise<void> {
    if (!editingTask || !commentBody.trim()) return;
    taskBusy = true;
    try {
      const created = await getSgdsClient().createComment(editingTask.id, commentBody.trim());
      comments = [...comments, created.comment];
      commentBody = '';
    } catch (errorValue) {
      taskError = errorValue instanceof Error ? errorValue.message : String(errorValue);
    } finally {
      taskBusy = false;
    }
  }

  async function moveTask(task: SgdsTask, columnId: string): Promise<void> {
    if (!canEdit || !detail || task.column_id === columnId) return;
    try {
      await getSgdsClient().moveTask(task.id, { rev: task.rev, column_id: columnId });
      await reloadBoard();
      await loadBoards();
    } catch (errorValue) {
      report(errorValue, m.sgdsTaskSaveFailed());
      await reloadBoard();
    }
  }

  function onDragStart(event: DragEvent, task: SgdsTask): void {
    if (!canEdit) return;
    draggingId = task.id;
    event.dataTransfer?.setData('text/plain', task.id);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
  }

  function onDragOver(event: DragEvent, columnId: string): void {
    if (!draggingId) return;
    event.preventDefault();
    dropColumn = columnId;
  }

  function onDrop(event: DragEvent, columnId: string): void {
    event.preventDefault();
    const taskId = draggingId ?? event.dataTransfer?.getData('text/plain') ?? '';
    const task = detail?.tasks.find((row) => row.id === taskId);
    draggingId = null;
    dropColumn = null;
    if (task) void moveTask(task, columnId);
  }

  function priorityClass(priority: SgdsTask['priority']): string {
    return `prio-${priority}`;
  }

  function columnCount(columnId: string): number {
    return tasksByColumn.get(columnId)?.length ?? 0;
  }
</script>

<div class="sgds-boards" data-testid="sgds-boards">
  <aside class="board-list">
    <div class="board-tools">
      <span class="board-tools-title"><FolderKanban size={12} /> {m.sgdsBoards()}</span>
      <button class="sgds-icon-btn" title={m.sgdsRefresh()} onclick={() => void loadBoards()} disabled={loading}>
        <RefreshCw size={12} class={loading ? 'spin' : ''} />
      </button>
      <button class="pix-btn ok tiny" data-testid="sgds-new-board" onclick={() => (creatingBoard = true)}>
        <Plus size={12} /> {m.sgdsNewBoard()}
      </button>
    </div>

    {#if error}
      <div class="board-error">{error}</div>
    {/if}

    <div class="board-rows">
      {#if !boards.length && !loading}
        <div class="board-empty">
          <FolderKanban size={20} />
          <span>{m.sgdsNoBoards()}</span>
          <small>{m.sgdsNoBoardsHint()}</small>
        </div>
      {/if}
      {#each boards as board (board.id)}
        <button
          class="board-row"
          class:active={selectedId === board.id}
          data-testid="sgds-board-row-{board.id}"
          onclick={() => void openBoard(board)}
        >
          <span class="board-row-title">{board.name}</span>
          <span class="board-row-meta">
            {board.task_count} {m.sgdsTasks()}
            <ChevronRight size={10} />
          </span>
        </button>
      {/each}
    </div>
  </aside>

  <section class="board-detail" data-testid="sgds-board-detail">
    {#if boardLoading}
      <div class="board-empty detail"><RefreshCw size={20} class="spin" /></div>
    {:else if !detail}
      <div class="board-empty detail">
        <FolderKanban size={22} />
        <span>{m.sgdsNoBoards()}</span>
      </div>
    {:else}
      <header class="board-detail-head">
        <div class="board-detail-title">
          <span class="board-dot" style="background: {detail.board.columns[0]?.color ?? '#888'}"></span>
          {detail.board.name}
        </div>
        <span class="board-role">{detail.role}</span>
        <button class="sgds-icon-btn" title={m.sgdsRefresh()} onclick={() => void reloadBoard()}>
          <RefreshCw size={12} />
        </button>
      </header>

      <div class="board-columns">
        {#each detail.board.columns as column (column.id)}
          <div
            class="board-column"
            class:drop-target={dropColumn === column.id}
            role="group"
            aria-label={column.name}
            ondragover={(event) => onDragOver(event, column.id)}
            ondragleave={() => (dropColumn = dropColumn === column.id ? null : dropColumn)}
            ondrop={(event) => onDrop(event, column.id)}
          >
            <header class="column-head">
              <span class="column-dot" style="background: {column.color}"></span>
              <span class="column-name">{column.name}</span>
              <span class="column-count">{columnCount(column.id)}</span>
              {#if column.wip_limit}
                <span class="column-wip" class:over={columnCount(column.id) >= column.wip_limit}>
                  WIP {column.wip_limit}
                </span>
              {/if}
              {#if canEdit}
                <button class="column-add" title={m.sgdsNewTask()} onclick={() => openCreateTask(column.id)}>
                  <Plus size={11} />
                </button>
              {/if}
            </header>
            <div class="column-tasks">
              {#each tasksByColumn.get(column.id) ?? [] as task (task.id)}
                <div
                  class="task-card {priorityClass(task.priority)}"
                  class:dragging={draggingId === task.id}
                  draggable={canEdit}
                  role="button"
                  tabindex="0"
                  data-testid="sgds-task-{task.id}"
                  onkeydown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      void openTask(task);
                    }
                  }}
                  ondragstart={(event) => onDragStart(event, task)}
                  ondragend={() => {
                    draggingId = null;
                    dropColumn = null;
                  }}
                  onclick={() => void openTask(task)}
                >
                  <div class="task-title">{task.title}</div>
                  <div class="task-meta">
                    <span class="task-priority">{task.priority}</span>
                    {#if task.labels.length}
                      <span class="task-labels">{task.labels.slice(0, 3).join(' · ')}</span>
                    {/if}
                    {#if task.comment_count > 0}
                      <span class="task-comments"><MessageSquare size={9} /> {task.comment_count}</span>
                    {/if}
                    {#if task.due_date}<span class="task-due">{task.due_date}</span>{/if}
                  </div>
                </div>
              {/each}
              {#if !columnCount(column.id)}
                <div class="column-empty">{m.sgdsNoTasks()}</div>
              {/if}
            </div>
          </div>
        {/each}
      </div>
    {/if}
  </section>

  {#if creatingBoard}
    <div class="sgds-modal-backdrop" role="presentation" onclick={() => (creatingBoard = false)}>
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="sgds-modal pix-panel" onclick={(event) => event.stopPropagation()}>
        <div class="sgds-modal-head">
          <span>{m.sgdsNewBoard()}</span>
          <button class="sgds-icon-btn" onclick={() => (creatingBoard = false)}><X size={13} /></button>
        </div>
        <input
          class="pix-input"
          data-testid="sgds-board-name"
          bind:value={newBoardName}
          placeholder={m.sgdsBoardName()}
        />
        <div class="sgds-modal-actions">
          <button class="pix-btn tiny" onclick={() => (creatingBoard = false)}>{m.sgdsCancel()}</button>
          <button class="pix-btn ok tiny" onclick={createBoard} disabled={busy || !newBoardName.trim()}>
            {m.sgdsCreate()}
          </button>
        </div>
      </div>
    </div>
  {/if}

  {#if taskOpen}
    <div class="sgds-modal-backdrop" role="presentation" onclick={() => (taskOpen = false)}>
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="sgds-modal task-modal pix-panel" onclick={(event) => event.stopPropagation()}>
        <div class="sgds-modal-head">
          <span>{editingTask ? m.sgdsEditTask() : m.sgdsNewTask()}</span>
          <button class="sgds-icon-btn" onclick={() => (taskOpen = false)}><X size={13} /></button>
        </div>
        {#if taskError}<div class="board-error">{taskError}</div>{/if}
        <input
          class="pix-input"
          data-testid="sgds-task-title-input"
          bind:value={taskTitle}
          placeholder={m.sgdsTaskTitle()}
        />
        <textarea
          data-testid="sgds-task-description"
          rows="4"
          bind:value={taskDescription}
          placeholder={m.sgdsTaskDescription()}
          disabled={!canEdit}
        ></textarea>
        <div class="task-form-row">
          <label>
            <span>{m.sgdsTaskColumn()}</span>
            <select class="pix-select" bind:value={taskColumn} disabled={!canEdit}>
              {#each detail?.board.columns ?? [] as column (column.id)}
                <option value={column.id}>{column.name}</option>
              {/each}
            </select>
          </label>
          <label>
            <span>{m.sgdsTaskPriority()}</span>
            <select class="pix-select" bind:value={taskPriority} disabled={!canEdit}>
              <option value="low">low</option>
              <option value="normal">normal</option>
              <option value="high">high</option>
              <option value="urgent">urgent</option>
            </select>
          </label>
          <label>
            <span>{m.sgdsTaskLabels()}</span>
            <input class="pix-input" bind:value={taskLabels} placeholder="tag, tag" disabled={!canEdit} />
          </label>
        </div>

        {#if editingTask}
          <div class="task-comments-block">
            <div class="task-comments-head">
              <MessageSquare size={11} /> {m.sgdsTaskComments()} ({comments.length})
            </div>
            <div class="task-comments-list">
              {#each comments as comment (comment.id)}
                <div class="task-comment">
                  <b>{comment.author.display_name}</b>
                  <span>{formatSgdsDate(comment.created_at)}</span>
                  <p>{comment.body}</p>
                </div>
              {/each}
            </div>
            <div class="task-comment-compose">
              <input
                class="pix-input"
                bind:value={commentBody}
                placeholder={m.sgdsTaskCommentPh()}
                onkeydown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    void postComment();
                  }
                }}
              />
              <button class="pix-btn ok tiny" onclick={postComment} disabled={taskBusy || !commentBody.trim()}>
                <Send size={11} />
              </button>
            </div>
          </div>
        {/if}

        <div class="sgds-modal-actions">
          {#if editingTask && canEdit}
            <button class="pix-btn danger tiny" onclick={deleteTask} disabled={taskBusy}>
              <Trash2 size={11} /> {m.sgdsDelete()}
            </button>
          {/if}
          <span class="modal-fill"></span>
          <button class="pix-btn tiny" onclick={() => (taskOpen = false)}>{m.sgdsCancel()}</button>
          <button
            class="pix-btn ok tiny"
            data-testid="sgds-task-save"
            onclick={saveTask}
            disabled={taskBusy || !canEdit || !taskTitle.trim()}
          >
            {m.sgdsSave()}
          </button>
        </div>
      </div>
    </div>
  {/if}
</div>

<style>
  .sgds-boards {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: 250px minmax(0, 1fr);
    font-family: var(--pix-font);
    background: var(--pix-bg);
  }
  .board-list {
    min-height: 0;
    display: flex;
    flex-direction: column;
    border-right: 1px solid var(--pix-border);
    background: var(--pix-bg-2);
  }
  .board-tools {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 8px;
    border-bottom: 1px solid var(--pix-border);
  }
  .board-tools-title {
    flex: 1;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 10px;
    font-weight: bold;
    color: var(--pix-cyan);
  }
  .board-tools button {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 3px 8px !important;
    font-size: 9px !important;
  }
  .board-error {
    color: #ff8d85;
    font-size: 9px;
    padding: 5px 8px;
    word-break: break-word;
  }
  .board-rows {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
  }
  .board-row {
    width: 100%;
    display: flex;
    flex-direction: column;
    gap: 3px;
    text-align: left;
    border: 0;
    border-bottom: 1px solid rgba(255, 255, 255, 0.04);
    background: transparent;
    color: var(--pix-fg);
    padding: 8px 10px;
    cursor: pointer;
    font-family: var(--pix-font);
  }
  .board-row:hover { background: var(--pix-bg-3); }
  .board-row.active {
    background: rgba(76, 214, 255, 0.08);
    box-shadow: inset 2px 0 0 var(--pix-cyan);
  }
  .board-row-title { font-size: 10px; font-weight: bold; }
  .board-row-meta {
    display: flex;
    align-items: center;
    gap: 4px;
    color: var(--pix-fg-dim);
    font-size: 8px;
  }
  .board-empty {
    height: 100%;
    min-height: 150px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 6px;
    color: var(--pix-fg-dim);
    font-size: 10px;
    text-align: center;
    padding: 20px;
  }
  .board-empty small { font-size: 9px; opacity: 0.8; }
  .board-empty.detail { flex: 1; }
  .board-detail {
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .board-detail-head {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 12px;
    border-bottom: 1px solid var(--pix-border);
    background: var(--pix-bg-2);
  }
  .board-detail-title {
    flex: 1;
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--pix-accent-2);
    font-size: 11px;
    font-weight: bold;
  }
  .board-dot { width: 8px; height: 8px; display: inline-block; }
  .board-role {
    border: 1px solid var(--pix-border);
    padding: 0 5px;
    color: var(--pix-fg-dim);
    font-size: 8px;
  }
  .board-columns {
    flex: 1;
    min-height: 0;
    display: flex;
    gap: 8px;
    padding: 10px;
    overflow-x: auto;
    overflow-y: hidden;
    align-items: flex-start;
  }
  .board-column {
    flex: 0 0 210px;
    max-height: 100%;
    display: flex;
    flex-direction: column;
    border: 1px solid var(--pix-border);
    background: var(--pix-bg-2);
    min-height: 120px;
  }
  .board-column.drop-target {
    border-color: var(--pix-cyan);
    box-shadow: 0 0 0 1px var(--pix-cyan) inset;
  }
  .column-head {
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 5px 7px;
    border-bottom: 1px solid var(--pix-border);
    background: var(--pix-bg-3);
  }
  .column-dot { width: 7px; height: 7px; flex: 0 0 7px; }
  .column-name {
    flex: 1;
    min-width: 0;
    font-size: 9px;
    font-weight: bold;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .column-count { color: var(--pix-fg-dim); font-size: 8px; }
  .column-wip { color: var(--pix-fg-dim); font-size: 8px; }
  .column-wip.over { color: #ff8d85; }
  .column-add {
    border: 0;
    background: transparent;
    color: var(--pix-fg-dim);
    cursor: pointer;
    padding: 0 2px;
  }
  .column-add:hover { color: var(--pix-cyan); }
  .column-tasks {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 5px;
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .column-empty {
    color: var(--pix-fg-dim);
    font-size: 8px;
    text-align: center;
    padding: 10px 4px;
    opacity: 0.7;
  }
  .task-card {
    border: 1px solid var(--pix-border);
    border-left: 2px solid var(--pix-border-hi);
    background: var(--pix-bg);
    padding: 5px 7px;
    cursor: pointer;
    user-select: none;
  }
  .task-card:hover { border-color: var(--pix-cyan); }
  .task-card.dragging { opacity: 0.45; }
  .task-card.prio-high { border-left-color: var(--pix-accent-2); }
  .task-card.prio-urgent { border-left-color: #ff6b6b; }
  .task-card.prio-low { border-left-color: var(--pix-green); }
  .task-title { font-size: 9px; font-weight: bold; line-height: 1.35; }
  .task-meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 5px;
    margin-top: 4px;
    color: var(--pix-fg-dim);
    font-size: 7px;
  }
  .task-priority { text-transform: uppercase; letter-spacing: 0.5px; }
  .task-labels { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 110px; }
  .task-comments { display: inline-flex; align-items: center; gap: 2px; }
  .task-due { margin-left: auto; }
  .task-modal { width: min(620px, 100%); }
  .task-modal > input,
  .task-modal textarea {
    width: 100%;
    box-sizing: border-box;
  }
  .task-modal textarea {
    resize: vertical;
    background: var(--pix-bg-3);
    border: 1px solid var(--pix-border);
    color: var(--pix-fg);
    font-family: var(--pix-font);
    font-size: 10px;
    padding: 6px;
    line-height: 1.45;
  }
  .task-form-row {
    display: grid;
    grid-template-columns: 1fr 1fr 1fr;
    gap: 6px;
  }
  .task-form-row label {
    display: flex;
    flex-direction: column;
    gap: 3px;
    font-size: 8px;
    color: var(--pix-fg-dim);
  }
  .task-form-row input,
  .task-form-row select { font-size: 9px; padding: 4px 5px; }
  .task-comments-block {
    display: flex;
    flex-direction: column;
    gap: 5px;
    border-top: 1px dashed var(--pix-border);
    padding-top: 6px;
  }
  .task-comments-head {
    display: flex;
    align-items: center;
    gap: 4px;
    font-size: 9px;
    color: var(--pix-cyan);
  }
  .task-comments-list {
    max-height: 160px;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .task-comment {
    border-left: 2px solid var(--pix-border);
    padding-left: 6px;
    font-size: 9px;
  }
  .task-comment b { color: var(--pix-cyan); font-size: 9px; }
  .task-comment span { margin-left: 5px; color: var(--pix-fg-dim); font-size: 8px; }
  .task-comment p { margin: 2px 0 0; white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.45; }
  .task-comment-compose { display: flex; gap: 5px; }
  .task-comment-compose input { flex: 1; }
  .task-comment-compose button { flex: 0 0 auto; }
  .sgds-modal-backdrop {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.55);
    z-index: 4000;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 20px;
  }
  .sgds-modal {
    width: min(560px, 100%);
    padding: 14px;
    display: flex;
    flex-direction: column;
    gap: 9px;
    border-width: 2px;
  }
  .sgds-modal-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    color: var(--pix-accent-2);
    font-size: 11px;
    font-weight: bold;
  }
  .sgds-modal input,
  .sgds-modal select {
    width: 100%;
    box-sizing: border-box;
    padding: 5px 6px;
  }
  .sgds-modal-actions { display: flex; align-items: center; gap: 6px; }
  .modal-fill { flex: 1; }
  .sgds-icon-btn {
    border: 0;
    background: transparent;
    color: var(--pix-fg-dim);
    cursor: pointer;
    padding: 2px;
  }
  .sgds-icon-btn:hover { color: var(--pix-cyan); }
  :global(.spin) { animation: sgds-board-spin 0.9s linear infinite; }
  @keyframes sgds-board-spin { to { transform: rotate(360deg); } }

  @media (max-width: 900px) {
    .sgds-boards { grid-template-columns: 1fr; grid-template-rows: minmax(140px, 0.6fr) minmax(260px, 1.4fr); }
    .board-list { border-right: 0; border-bottom: 1px solid var(--pix-border); }
    .board-column { flex-basis: 180px; }
    .task-form-row { grid-template-columns: 1fr; }
  }
</style>