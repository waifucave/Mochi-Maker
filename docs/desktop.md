# The desktop build

`packages/desktop` (roadmap M14) is Mochi Maker in an Electron window: the same editor,
with files on disk instead of the browser's downloads and uploads, auto-saved copies, and the
bridge built in. Electron is MIT-licensed (`THIRD_PARTY_NOTICES.md`).

## Building and running

```sh
npm run build && npm run build:editor          # the packages and the editor's build
npm run build -w @mochi-maker/desktop          # app/: the bundled main process, preload and editor
npm run start -w @mochi-maker/desktop          # run it with the Electron from node_modules
npm run package:linux -w @mochi-maker/desktop  # out/Mochi Maker-linux-x64/mochi-maker (unsigned)
```

`build.mjs` bundles the main process (ES module) and the preload (CommonJS, as a sandboxed preload
must be) with Vite. Only `electron` and Node's built-in modules stay outside, so the app needs no
`node_modules`. It then copies the editor's `dist/` in as the page. `package.mjs` runs
@electron/packager: `node package.mjs <linux|win32|darwin> [x64|arm64]` writes
`out/Mochi Maker-<platform>-<arch>/`, with the app in `resources/app.asar`, Electron's `LICENSE`
and `LICENSES.chromium.html` beside the executable, and no signature.

**The icon.** The app's icon has one source, `packages/editor/public/mochi-maker.svg`, written by
hand: a white mochi on a green rounded square. The editor uses it as its favicon. `build.mjs` runs
`icons.mjs`, which rasterizes that file with its own small rasterizer (it reads only the file's
rounded rectangle and paths) and fast-png. It writes `icons/`: PNGs from 16 to 1024 pixels, the
Windows `.ico` and the macOS `.icns`. The packager embeds the `.ico` or `.icns`, and the window
sets the 512-pixel PNG as its own icon (Linux has no icon in the file). The smoke test checks the
window's icon on every system, the bundle's on macOS and the executable's on Windows.

### Windows and macOS: the Desktop workflow

`.github/workflows/desktop.yml` builds the app on each system's own runner: Windows x64
(`windows-latest`), macOS arm64 and x64 (`macos-15`, Apple silicon) and Linux x64. The x64 Mac app
is smoke-tested under Rosetta 2: the Intel runner (`macos-15-intel`) has no GPU, and there the
editor's view finds no WebGL2 (software GL does not start on that VM either), so the editor does
not come up. It runs by hand (Actions › Desktop › Run workflow) and on version tags (`v*`). The macOS x64 job runs
on tags, and by hand only with «macos_x64» or «release» checked, since macOS minutes cost ten times a
Linux minute. Each job:

1. installs, builds the packages and the editor, and packages the app with `package.mjs`;
2. on macOS, gives the bundle an ad-hoc signature (Apple silicon runs only signed code);
3. runs the smoke test, `node smoke.mjs <platform> <arch>` (also `npm run smoke -w
   @mochi-maker/desktop`): the packaged app starts, opens golden 1's project folder, exports it into
   a folder (the dialogs answered by `MOCHI_DESKTOP_PICKS`), checks the files and the app identifier,
   and quits;
4. keeps the zipped app as the run's artifact (`mochi-maker-<platform>-<arch>`, 30 days). The macOS
   zip is made with `ditto`, so the bundle keeps its symlinks and permissions.

The builds are unsigned:

- **Windows:** SmartScreen warns on first start until the person chooses "Run anyway". An installer
  (Squirrel or MSI) is a later step.
- **macOS:** an un-notarized app is quarantined when downloaded: the person allows it in System
  Settings › Privacy & Security › Open Anyway (macOS 15 and later), opens it with right-click ›
  Open (earlier versions), or removes the flag (`xattr -dr com.apple.quarantine "Mochi Maker.app"`). A
  universal build would join both architectures with `@electron/universal`.

**Releases**. Mochi Maker has one version, the one in the root `package.json` (every package,
the app's About and file properties through `identity.mjs`, the command line's `--version`, the
MCP server, the bridge's host, and the files it writes; `packages/cli/test/version.test.ts` checks
they agree). A release's tag is `v` plus that version.

**Making a release.** Set the version in `package.json` (all packages) and add its section to
`CHANGELOG.md`, on `main`. Then start the release in one of two ways:

- **From the Actions page:** only people with write access to the repository can run a workflow
  by hand. Open **Actions**, choose the **Desktop** workflow, and choose **Run workflow** on the
  branch `main` with «release» checked. The release creates the tag `v<version>` itself, at the
  commit the run started on.
- **With a tag:** push the tag `v<version>` on that commit.

A run by hand without «release» builds and smoke-tests the apps, and releases nothing, whatever
branch or tag it is started from. Only a pushed tag starts a release by tag; a run by hand with
«release» from anything but `main` is refused («A release by hand is made from main»).

**The gate.** The `check` job runs `packages/desktop/release-check.mjs --github` before anything
is built. It fails, and nothing is built, unless:

- `CHANGELOG.md` has a section for the version;
- on a pushed tag, the tag is `v` plus the version;
- by hand with «release», the run is on `main`, and the tag `v<version>` does not exist yet;
- in both, no release exists for the tag, published or draft.

Each problem is named: for example «The tag v0.1.0 exists already: the release exists, or was made
by a tag. Nothing is built.» A run by hand without «release» checks only the version and the
changelog.

**The release job.** After the four builds (the macOS x64 app is always built for a release) and
the `web` job (the editor's web build, zipped as `mochi-maker-web.zip`), it runs the same gate
again, then the steps in `packages/desktop/release.mjs`:

1. `draft`: reads the tag (the tag rule below), then creates a draft pre-release at the run's
   commit, titled «Mochi Maker 0.1.0», with the notes from `packages/desktop/release-notes.md`
   (what Mochi Maker is, the five zips, what each system says about an unsigned app and what to
   do, what works and what is switched off, and where to report a problem), and uploads the four
   zipped apps and the zipped web build to it;
2. `files`: downloads every file of the draft back and compares it, by SHA-256, with what was
   built;
3. `publish`: reads the tag again, then publishes the draft (a pre-release, while the apps are
   unsigned). If the call gets no answer, it reads the release again: published, it goes on;
   still a draft, it sends the call again;
4. `verify`: checks that the tag points at the run's commit, that the release is a published
   pre-release, and that it holds the five files with the sizes and digests that were built. It
   reads again a few times, some seconds apart, before it concludes anything.

**The tag rule** is the one difference between the two starts; every call is the same. On a
pushed tag, the tag must point at the run's commit. By hand, no tag may exist yet: publishing
creates it, at the run's commit. If a person pushes the tag while a run by hand builds, the run
stops before publishing.

**Nothing half-made.** Until step 3 the release is a draft, which only people with write access
see, and by hand no tag exists yet. If a step before publishing fails, `release.mjs cleanup`
deletes the draft this run created (by its id), and nothing else.

**A published release is never taken down by the run.** If `verify` still finds a problem after
publishing, the job fails with a message that starts «Published, but …» and says what differs
(the tag at another commit, a file missing or with another digest), and deletes nothing: neither
the release nor its tag. A person decides what to do with it. A tag that a person pushed is never
deleted either.

Two release runs never overlap: the second waits, then stops at the gate.

**A rehearsal.** In a private repository, **Run workflow** with «rehearsal» checked (and «release»
not) rehearses the whole release path without touching a version: the same jobs, and the same
steps of `release.mjs` in the same order, with a throwaway tag `rehearsal-<run number>` at the
run's commit and a title that says REHEARSAL. Its last step, `remove`, deletes the release and the
tag with the cleanup's own rule, and fails unless nothing of the rehearsal is left. Unlike a real
release, a rehearsal is removed even when a check fails after publishing: nothing of it may stay. The gate
refuses it in a public repository, with «release» checked as well, or while its tag or a release
for it exists. It never looks at `v<version>`, and every step refuses any other tag for it, so it
cannot create, replace or delete the real release.

**No second run.** The tag that a release by hand creates is made with the run's own token, and
GitHub starts no workflow run for that. So the Desktop workflow does not start again on its tag,
and no workflow listens to releases being published.

`mochi-maker --version` (the packaged app) prints the version and quits; the smoke test checks it,
with the macOS bundle's version and the Windows file properties.

**Signing, for later.** Running the workflow by hand with «sign» checked runs the signing steps
instead of the ad-hoc signature. They need these repository secrets, and fail naming the first one
missing:

| Secret | For |
|---|---|
| `MAC_CERTIFICATE_P12_BASE64`, `MAC_CERTIFICATE_PASSWORD` | the Developer ID Application certificate, base64 |
| `MAC_SIGNING_IDENTITY` | its name, e.g. `Developer ID Application: … (TEAMID)` |
| `APPLE_ID`, `APPLE_TEAM_ID`, `APPLE_APP_PASSWORD` | notarization with `notarytool` (an app-specific password) |
| `WINDOWS_CERTIFICATE_PFX_BASE64`, `WINDOWS_CERTIFICATE_PASSWORD` | the code-signing certificate, base64 |

macOS signs with the hardened runtime and `entitlements.mac.plist` (JIT and unsigned executable
memory, which Electron's V8 needs), notarizes and staples; Windows signs `mochi-maker.exe` with
`signtool` and a timestamp. These steps have not run yet: there are no secrets.

**The app identifier** is `com.waifucave.mochimaker`, in `packages/desktop/identity.mjs`:

- **macOS:** the packager (`package.mjs`) writes it as the bundle ID in `Info.plist`, and the
  helper apps' IDs derive from it (`com.waifucave.mochimaker.helper`). The category is
  `public.app-category.graphics-design`. Signing takes the identifier from `Info.plist`.
- **Windows:** the main process sets it as the AppUserModelID (`app.setAppUserModelId`) before any
  window; taskbar grouping and pinning follow it.
- **The data folder follows the product name, «Mochi Maker», not the identifier:**
  `~/Library/Application Support/Mochi Maker` on macOS, `%APPDATA%\Mochi Maker` on Windows,
  `~/.config/Mochi Maker` on Linux. The product is not renamed and the app does not call
  `app.setName`, so auto-saves, recent projects and bridge tokens stay where they are.
- The smoke test checks it on each system: the bundle ID and every helper's under it on macOS, the
  AppUserModelID on Windows, none elsewhere.

## Files

The in-window menus stay as they are. In the desktop build, their File actions go to the disk:

| Action | Desktop behavior |
|---|---|
| Open, Open Folder (Ctrl+O) | A folder dialog: the project folder (`<name>.mochi/`) is read and opened. |
| Recent | The last ten project folders that still exist (`<userData>/recent.json`). |
| Save (Ctrl+S) | Writes the project folder in place, each file atomically (a temporary file, then a rename). Files the project no longer has (deleted meshes, deformers, motions, unused assets) are removed; unrelated files such as notes.json and the command history are left alone and excluded from Save As. A project never saved asks for a folder first. Save on close waits for a write already in progress. Edits made during the write keep the window open, with a message naming the folder and saying what remains unsaved. When an edit arrives during Save, the editor makes a fresh recovery copy before retiring the older ones. If a write fails, the editor reports the error and keeps the project open. |
| Save As (Ctrl+Shift+S) | A save dialog; `.mochi` is added to the name. |
| Import Art, Link Art | A file dialog (PSD, ORA, PNG); the art is imported and linked (below). |
| Import Physics | A file dialog for `.physics3.json`, run through `physics.import`. |
| Import Model | A folder dialog: the model folder's files are read (nothing is written) and imported as a new project ([`import.md`](import.md)); it is unsaved, so Save asks for a folder. |
| Export, Export Motions | A folder dialog: the exported files are written into it. Export Motions reports an empty motion list without writing anything. |

Exporting an image sequence, a video or the PSD of the pose writes into a folder chosen
in a dialog. Questions that ask for a name (Save As, a marker, an event, a template, a mesh preset)
are the editor's own dialog, since Electron has no `window.prompt`.

Closing the window with unsaved work asks **Save**, **Don't Save** or **Cancel**. Save saves
(asking for a folder if needed) and then closes; if that save is cancelled, the window stays.
Don't Save closes and removes the project's auto-saved copies.

When the desktop app opens a project, it remembers the contents of the project files and any
interrupted save. Before saving, it compares that revision again under the folder lock.
If another editor saved changes, your edits stay open. Use Save As in another folder to keep
both versions, or reopen to work with the changes on disk. A recovery copy without a known
opening revision needs a new destination when the old folder already contains a project.

## Auto-saved copies and recovery

A [project save journal](core.md) protects the folder during Save. If the app stopped during a
save, reopen the folder and save again to finish the write. If the editor reports a conflict,
inspect the later edits and use Save As in a different folder. The copies below cover edits that
were still unsaved.

- **When:** every 60 seconds, if the project has unsaved changes (`AUTOSAVE_MS`), including while a Save dialog is open.
- **What:** the whole project folder, as a save writes it, plus `meta.json` (the name, the
  project's folder if it has one, and the time).
- **Where:** `<userData>/autosave/<key>/<time>/`. Each opened or new project gets its own key.
  `<userData>` is `~/.config/Mochi Maker` on Linux, `%APPDATA%\Mochi Maker` on Windows and
  `~/Library/Application Support/Mochi Maker` on macOS. `MOCHI_DESKTOP_USER_DATA` moves it.
- **How many:** the newest **5** per project. Saving the project, or choosing Don't Save, removes
  its copies.
- **Recovery:** while the app runs, `<userData>/autosave/session.lock` exists, and a clean exit
  removes it. If the next start finds it, the app did not end cleanly: a dialog lists the newest
  copy of each project, to **Recover** or **Discard**. If the newest copy was interrupted before its metadata or project manifest was written, the previous copy is offered. A recovered project counts as unsaved; Save
  writes it back to its own folder.

## The live link on the disk

Import Art links the file. The main process watches it (`fs.watch`, debounced by 150 ms) and tells
the page when it changes. The page then runs the same check as in the browser: a changed size or
modification time re-imports, as one undoable step. There is no polling.

## The bridge

The main process runs the bridge endpoint (`BridgeServer` from `@mochi-maker/bridge`) on
`127.0.0.1:47831`, the same address as `mochi-maker bridge`. So `mochi-maker mcp --bridge` and
other agents reach the desktop app exactly as they reach the browser. Differences:

- it starts with the app, and nothing else needs to run;
- the window pairs itself as the host with the server's pairing code, given to it over IPC and
  never shown;
- `/host` accepts the app's origin, `mochi://app`;
- its state (the host and agent tokens) is in `<userData>/bridge-state.json`.

Agents still need a token, made in Agent access as before. If the port is taken, for example by a
running `mochi-maker bridge`, the app starts without its own bridge and says so in the status line.
`MOCHI_DESKTOP_BRIDGE_PORT` moves it, and `MOCHI_DESKTOP_NO_BRIDGE=1` turns it off.

## Security

- **The page has no Node:** `contextIsolation`, `sandbox` and `nodeIntegration: false`.
  `require` and `process` are undefined there (the end-to-end test checks this).
- **A narrow preload API**, `window.mochiDesktop`:
  - one IPC channel per function;
  - each handler checks that the caller is the app's own page;
  - each argument is checked for shape.
- **Checked paths.** The page cannot name an arbitrary path.
  - Reading art, watching it, saving a project and opening a recent project all go through
    `PathGuard`.
  - A path must be absolute, without NUL, and inside a folder or file the person chose in a dialog
    this session (or a recent project). The check follows symbolic links (`realpath`, through the
    nearest existing ancestor).
  - Writes take only project file names (`mochi-project.json`, `meshes/…json`,
    `assets/sha256-….png` and the like) or relative export paths without `..`.
- **Sizes checked before reading.** A project or model folder is listed and its files' sizes
  summed from the disk before any file is read, and an art or physics file is checked by its size,
  against the caps on files from others ([`limits.md`](limits.md)); one past a cap is refused as
  too large.
- **The app's own scheme.** The page is served from `mochi://app/`, with this content security
  policy:

  ```
  default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline';
  img-src 'self' data: blob:; font-src 'self' data:;
  connect-src 'self' data: blob: ws://127.0.0.1:* http://127.0.0.1:*; worker-src 'self' blob:;
  media-src 'self' data: blob:; object-src 'none'; base-uri 'none'; form-action 'none';
  frame-ancestors 'none'
  ```

  `X-Content-Type-Options: nosniff` is also set.
- **No way out.** Navigation away from the app is blocked, `window.open` is denied, and the only
  permissions granted are clipboard read and write.
- **Menus.** On Linux and Windows there is no native menu (the in-window menus do it all). On
  macOS there is the minimal application menu: the app menu (Quit), Edit (for copy and paste in
  text fields) and Window.

## Tests

- `packages/desktop/test/identity.test.ts`: the app identifier, the Windows call on Windows only,
  and that the packager gets it while the product name stays.
- `packages/desktop/test/main.test.ts`, in Node without Electron:
  - the path guard, symbolic links included;
  - project writes and pruning, and export writes;
  - the auto-saves (keep 5, crash detection, clearing, bad keys);
  - recent projects;
  - the bridge (start, pairing code, `GET /`, a port already in use).
- `packages/desktop/test/app.test.ts`, the built app in Electron. It runs headless through
  Playwright's Electron driver, with `--ozone-platform=headless` and SwiftShader.
  `MOCHI_DESKTOP_PICKS` answers the dialogs in order. It checks that the app:
  - keeps the page sandboxed and refuses paths no dialog chose;
  - opens, saves and exports;
  - imports, watches and re-checks art;
  - gets the bridge connected;
  - blocks navigation;
  - auto-saves, is killed, then recovers and saves;
  - asks on close (Cancel, then Save);
  - and, when `out/` holds the Linux package, starts it.

  It is skipped when the Electron binary is missing (npm downloads it on install), unless
  `MOCHI_MAKER_REQUIRE_DESKTOP=1`.
