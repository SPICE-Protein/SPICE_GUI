# Document Server

The Document Server workspace connects SPICE GUI to a lab SGDS instance. Files stay on that server; the desktop app reads metadata and file bytes through an API token. When no server is connected, the workspace is not shown.

## Connect

1. Open **Settings → General → Document Server**.
2. Enter the server URL, for example `https://lab.example.org`. A bare host gets `http://`; a trailing `/api` is ignored.
3. Paste an API token generated in the server website under the account settings.
4. Click **Connect**.

The token is stored in the app's local storage. Disconnecting removes the URL and token. The **Document Server** tab appears in the top bar while a connection is configured, including when the server is temporarily unreachable.

## Files

The Files tab has three columns: folders, the current folder's contents, and the selected file's details.

- **Upload** sends one or more files into the current folder. The server enforces its own upload limit.
- **New folder** creates a folder under the current one.
- **Search** queries the selected library across folders.
- Folder rows open a folder. The trash button on a folder deletes it with its contents.
- The file actions are download, rename, move, and delete.

Selecting a file loads a preview. Text files open as text; images render inline; other types show a download prompt. Very large text files are not previewed.

### Edit locks

Editing a shared file starts with **Start editing**. The server grants an exclusive lock for a few minutes; the app renews it while the editor is open. Another user sees who holds the lock, and metadata changes are blocked while that lock is active.

- Text files open in an editor. **Save content** writes a new version with the lock header and the version the edit started from.
- Other file types use **Replace file**.
- **Finish editing** releases the lock. The lock is also released when the workspace unmounts; if the app closes without releasing it, the lease expires.

Saving fails if the file changed after the lock was acquired. The app reports the version conflict instead of overwriting the newer version.

### Versions

The version history lists every stored version with size, author, and date. **Restore** creates a new version from the selected one. Restoring requires the edit lock.

## Threads

The Threads tab lists discussions for the selected library and filters by category or search text. Opening a thread marks it read.

- **New discussion** starts a thread with a title, category, and body.
- **Post** adds a reply. Locked threads reject replies.
- Authors and library editors can mark a thread solved.

Post bodies render as plain text with line breaks. The SGDS website remains the place for full LMS features and thread management.

## Boards

The Boards tab lists the selected library's boards and opens one as columns of cards. A card shows its priority and labels.

- **New board** creates a board in the current library. Board columns, their WIP limits and their order are set on the server website.
- Drag a card onto another column to move it. The server rejects a move that would exceed the column's WIP limit.
- Open a card to change its title, description, column, priority and labels, add a comment, or delete it.
- Moves and edits send the revision the card was read at. A stale revision is rejected with the fresh card instead of overwriting a newer edit.

## Shared inventory

The lab inventory is one list for the whole server, not a library resource. Turn it on with **Share on server** in Lab; every account then sees the same items here, in the desktop app, and on the server's Inventory page. See [Lab Operations §1.6](lab-operations.md).

## Store a project on the server

With a server connected, **Save** on a project that has no local file, and **Save As**, first ask whether the project goes to this computer or to the Document Server. Choosing the server opens the library, folder and file-name fields; the `.spiceproj` uploads as a normal document.

After that, **Save** writes a new version of the same server document under an edit lock, so repeated saves do not create copies. The association survives a restart. **Save As** can move the project elsewhere; choosing the local option drops the server association.

## Identity

The server account carries the ORCID iD used for ELN signing and exports. Set it once in the server website under **Account → Profile**; SPICE GUI adopts it on connect and writes it to the local identity store, so a new install does not ask for it again. Clearing the iD on the server leaves the desktop copy alone until it is replaced.

## Limits

- The GUI does not create libraries or manage members. Use the server website for both.
- The file browser lists up to 500 entries per request and does not page further.
- Threads are listed up to 200 per request.
- PDFs and office documents download rather than render inside the workspace.
- The workspace does not manage invitations, storage, or server settings. Board columns and WIP limits are edited on the server website.