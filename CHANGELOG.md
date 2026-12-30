# Changelog

Mochi Maker's releases. The version is the one in `package.json`; a release's tag is `v` plus it.

## 0.4.1

- The desktop app checks for changes when opening a project folder and again before saving.
  If another editor saved to the same folder, the open edits stay available for Save As.
- If a file of an interrupted save is missing, you can open the last saved version. The record
  of the unfinished save is kept beside it under a separate name.
- A project with a linked file or folder says so when it opens. Use Save As to save a copy in another folder.

## 0.4.0

- If the desktop app or a command stops during a project save on a local disk, reopening shows
  either the previous project or the new one, never a mixture. The next save finishes the write.
  If you edited files by hand in between, your edits are kept and you see a warning.
  Check the project then: some files may still be from before the save.
- After an interrupted save, open and save the project with this version before using an older one.
- Edits made while a save runs are kept in the recovery copy.
- A host can choose the panel language. More of the panel is available in Japanese.

## 0.3.0

- A full sample model, «Tsukimi»: 69 layers, physics, expressions and motions, with her project and the
  script that rigs her (`samples/`).
- A new, opened, imported or dropped project asks first when the open one has unsaved changes: save
  them, let them go, or stay.
- Home inside another app's panel keeps its buttons where they are when the recent projects appear.
- Physics opens beside the model. Dragging its pad starts the test, even with Test off.
- The toolbar wraps when needed. Parameter values, key diamonds and expression controls fit their
  palettes. Parts shows names first and distinguishes matching names by ID.
- The desktop and browser follow the system's light or dark appearance. Moving off the canvas
  clears the hover outline.
- Building texture pages for preview and export takes less time on large projects.

## 0.2.0

The editor inside another app's panel, and a fix that keeps a project from being written over.

- A layout for the editor inside another app's panel (`window.mochiPanel`,
  [`docs/editor.md`](docs/editor.md#inside-another-apps-panel)): the model fills the panel at
  every width, and the palettes are cards that open when asked.
- Saving a new or dropped-in project no longer writes into the folder of the project that was open
  before it.
- An app that hosts the editor can be asked for the folder before a save or an export is made
  (`pickFolder`), where its folder dialog opens only right after a press.
- In a frame of its own, the editor renders and exports what the app around it opened: its bytes were
  taken for something else (`data.arrayBuffer is not a function`).
- A model's idle motion no longer plays over the pose while it is edited.
- On macOS in Chromium, shortcuts use Command, as they are meant to.
- A motion picked while the Timeline is out of sight shows there when it opens, and the Graph
  Editor draws each curve in its row's color.
- Home opens and lists projects on the disk where there is one, and says how unsaved work is kept.

## 0.1.1

Adds a web build of the editor; no other change. The release also holds `mochi-maker-web.zip`:
the editor's static files, with relative paths and `index.html` at the top, to serve from a web
server or to host inside another app.

## 0.1.0

The first release: a pre-release of the desktop app, unsigned, for Windows (x64), macOS (Apple
silicon and Intel) and Linux (x64), with the command-line tool, the agent API and the MCP server
in the repository. Mochi Maker is a working editor, agent API and exporter, not yet at a 1.0
release. These work:

- the document model, commands, transactions, undo and redo, the replayable log and the project
  format; PSD, OpenRaster and PNG-folder import; automatic mesh generation, mesh editing, brushes
  and stroke meshing;
- deformers: nested warps and rotations, reparenting that keeps things in place, and canvas-space
  editing through Mochi2D's forward mapping;
- export of `.moc3` (versions 3–6, with `--moc-version auto`), textures and the runtime files
  through Mochi2D, with clipping masks, multiply and screen colors, hit areas, display info, user
  data, physics, expressions, pose, motions, sounds and motion sync;
- the agent API and the MCP server, with headless renders, sweeps and visual diffs;
- the editor: a web app over the same commands, with Mochi2D's view, a familiar layout (menu bar,
  toolbar, View area tabs and dockable palettes per workspace), rebindable shortcuts, a command
  bar, the timeline with the Dope Sheet and the Graph Editor, model templates, the usual parameter
  IDs, image and video export, and `window.mochi` for agents;
- the live bridge: agents work in the open editor through `mochi-maker bridge` (Mochi Studio's
  bridge protocol), with pairing, tokens with scopes, a control lease and `mochi-maker mcp
  --bridge`;
- the desktop app: the editor in Electron, with project folders saved straight to disk, auto-saved
  copies with recovery, the live link on a file watcher and the bridge built in; unsigned builds
  for Windows, macOS and Linux;
- the conformance pack (`conformance/`): every golden project exported at versions 3–6, with
  scenarios, results and reference renders, for checks by other implementations;
- version 6: offscreens and the version 6 blend modes, in the document, the editor's Inspector and
  view, the export and renders ([`docs/export.md`](docs/export.md#version-6)), tested on the
  project's own models;
- model import: a `.moc3` model folder (versions 3 to 6) opens as an editable project, from the
  File menu, the command line (`mochi-maker import-model`), the API and the MCP server; exported
  again without an edit, it evaluates as the file did in the cases the tests cover: the project's
  own exports, and synthetic models from other writers ([`docs/import.md`](docs/import.md));
- a command-line tool.

Glue and blend-shape authoring are not available in this build. Their code and tests are in the
repository behind the feature flags `glue` and `blendShapes`, which are off by default
([`docs/core.md`](docs/core.md#feature-flags)). Projects that hold glue or blend shapes still open,
but they do not export while the flags are off.
