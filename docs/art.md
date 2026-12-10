# Art import and mesh generation (M3)

This is what `@mochi-maker/art` and `@mochi-maker/geometry` do today, and how
to use them from the CLI and from code.

## Importing art

```sh
mochi-maker import Hana.mochi art/hana.psd --spacing 16 --preview import.png
mochi-maker import Hana.mochi art/layers/ --no-meshes
mochi-maker import Hana.mochi art/hana.ora --dry-run
```

`art.import` is an **operation**: it reads files and pixels, then changes the
document in one transaction made of ordinary commands. So the import is one
undo step, `--dry-run` shows the result without committing it, and the log
replays without the source file.

Art files are read within caps on their size, their images, their layers and what their
compressed data may inflate to; a file past one is refused as too large, which is not the same as
damaged ([`limits.md`](limits.md)).

| Source | Read with | What is kept |
|---|---|---|
| PSD (`.psd`, `.psb`) | ag-psd | groups (nested), layer position, visibility (also hidden through a group), opacity, blend mode, clipping; 16-bit channels are reduced to 8 bits |
| OpenRaster (`.ora`) | fflate + Mochi Maker's XML reader | nested stacks with offsets, visibility, opacity, `composite-op` |
| A folder of PNGs | — | `layers.json` (name, position, group path, visibility, opacity, blend mode, clipping) or `order.txt` (one file per line, bottom first), else natural file-name order |
| One PNG | — | one layer |

What the import does:

1. Every layer is trimmed to its non-transparent pixels and stored once, by
   content hash, in the project's assets.
2. Every layer group becomes a part (nested as in the file). Art without any group, imported without
   `parent`, gets one part named after the file holding its layers.
3. Every layer becomes a **layer** object. It records the source layer's
   visibility, opacity, blend mode, clipping and import notes.
4. Unless `meshes` is false, every visible layer gets a **mesh**, generated
   from its alpha (below). `includeHidden` meshes hidden layers too. Meshes
   follow the layer order inside their group's part.
5. **PSD clipping** (a layer clipped to the one below) becomes a clipping
   mask: the clipped mesh is masked by its base layer's mesh.
6. If the project has no layers yet, the canvas is set to the art's size
   (`setCanvas`: `ifEmpty` by default, or `always` or `never`).

**Not applied, but noted:**

- blend modes other than normal;
- group opacity and group blend modes;
- layer masks and layer effects;
- adjustment layers (skipped).

The notes are in each layer's `notes` and in the import result.

**Export IDs** come from the names: `Part_Head`, `ArtMesh_Face`. A name
without ASCII letters or digits (for example `目`) gets a generated ID such as
`ArtMesh12`, and the name stays as the display name.

The result lists the new parts, layers and meshes, plus the notes, and comes
with a preview image of the visible layers composited with normal blending.
The preview applies neither clipping nor blend modes.

## Generating meshes

```jsonl
{"name":"mesh.generate","args":{"layer":"@layer~face","part":"@part:Part_Head","spacing":20}}
{"name":"mesh.regenerate","args":{"target":"@mesh:ArtMesh_Face","spacing":12}}
```

The algorithm is Mochi Maker's own (`packages/geometry`):

1. **Mask:** pixels with alpha at or above `alphaThreshold` (default 8 of
   255), grown by `margin` pixels (default 3), so the mesh covers the art with
   room for filtering.
2. **Saddles removed:** two pixels touching only at a corner get a third
   pixel, so outlines never touch.
3. **Outlines traced** along pixel edges. Outer outlines and holes are
   separated by orientation. Islands smaller than `minIslandArea` and holes
   smaller than `minHoleArea` (both 16 px²) are dropped.
4. **Simplified** with Douglas–Peucker (`tolerance`, default 1.5 px, kept
   below the margin), then long edges are split so none exceeds
   `boundarySpacing`. If simplified outlines would cross, the tolerance is
   halved until they don't. At zero tolerance the traced outlines never
   cross.
5. **Interior vertices** on a jittered grid (`spacing`, `seed`), kept at
   least 0.6 × spacing away from the outline.
6. **Constrained Delaunay triangulation:**
   - incremental insertion with Lawson flips;
   - constraint recovery by edge flips;
   - an even-odd fill, so holes stay open and islands inside holes are kept.

   Orientation tests are evaluated in a canonical vertex order, so they are
   consistent between neighboring triangles.

**Guarantees, tested on random shapes:**

- every opaque pixel lies inside the mesh;
- every triangle faces forward (positive orientation in stored y-down
  coordinates, the format's culling rule, §2e);
- each outline is a boundary of the mesh;
- the same image and options give the same mesh.

Without `spacing`, the density aims at about 120 interior vertices per
island. More than 65,535 vertices is an error, with a fix that suggests a
larger spacing.

| Layer | Vertices | Time (Node 22) |
|---|---|---|
| 512 × 512, default spacing | 179 | 57 ms |
| 2048 × 2048, default spacing | 247 | 160 ms |
| 2048 × 2048, spacing 20 | 4,129 | 179 ms |
| 4096 × 4096, default spacing | 318 | 576 ms |

`mesh.generate` creates the mesh at the layer's canvas position, without a
deformer, and returns a wireframe preview. `mesh.regenerate` rebuilds an
existing mesh from its layer through `mesh.setTopology`, so its keyforms carry
over.

## Re-importing changed art

When the artist changes the PSD (or ORA, PNG or PNG folder) after import, `art.reimport` brings
the changes in without undoing the rig (design 6, "Re-import"):

```sh
npx mochi-maker reimport demo.mochi character.psd --dry-run   # report only
npx mochi-maker reimport demo.mochi character.psd             # one undoable transaction
```

**Matching.** Each layer records where it came from (`source`: `file#group/…/name`). Layers in the
file are matched to the project's layers by that group path and name, or by the name alone when
it is unique (the layer moved to another group; the result says where it was). Candidates are the
layers imported from the same file; if there are none (the file moved or was renamed), every
imported layer is a candidate, and a note says so.

**What changes:**

- **A matched layer whose pixels or bounds changed** gets the new pixels through `layer.setImage`.
  Its meshes keep their positions in every keyform. Their texture coordinates move by the change
  of the layer's top-left corner, so every vertex keeps showing the same canvas pixel. A matched
  layer that did not change is left alone, except for its recorded properties (visibility,
  opacity, blend mode, clipping, source).
- **A layer that is new in the file** is created as a layer, with its source, but is not meshed
  (`mesh.generate` makes a mesh when the person wants one). `addNew: false` skips them.
- **A layer that is no longer in the file** is kept, with its meshes. Its notes get "missing from
  … at re-import"; the note goes away if a later re-import finds the layer again.

**The report** (`art.reimport`'s result, the CLI's output, the editor's Art palette):

| Field | Meaning |
|---|---|
| `changed` | Layers with new pixels. For each: `boundsChanged`, `shapeChange` (the share of canvas pixels whose opacity flipped), and `movedFrom` when matched by name. |
| `refit` | Meshes that may need re-fitting, with reasons and measurements. `art outside the mesh`: more than 0.2 % of the new opaque pixels are outside the mesh. `mesh over empty pixels`: the share of the mesh's area over transparent pixels grew by more than 10 points. `bounds changed`: the layer moved or resized and its shape changed by more than 1 %. |
| `added`, `removed` | As above. |
| `unchanged` | Matched layers with the same pixels and bounds. |

Re-importing the same file twice changes nothing the second time.

## Layer sets: art split from one illustration

Layered art can also start as **one flat picture**, split into transparent layers outside Mochi
Maker: by hand, or by an image model that an agent calls
([illustration.md](illustration.md) is that workflow). Mochi Maker splits nothing and calls no
model. These tools make the steps around the splitting checkable: `mochi-maker layers …`, the MCP
tool `mochi_layers`, and `layers` in `@mochi-maker/api`.

```sh
mochi-maker layers prepare source.png --out work/base.png --size 1024x1536
mochi-maker layers crop work/base.png --box 380,210,260,240 --size 1024x1024 --out work/face.png
mochi-maker layers check work --overlay overlay.png
mochi-maker layers assemble work --out work/layers
mochi-maker import Hana.mochi work/layers --include-hidden
```

**`prepare`** makes the base picture: it reports a picture without transparent pixels (`opaque`:
the background is still there) and a figure whose outline tilts more than 5° from upright
(`lean`, a warning: it measures the outline, not which way the figure faces), trims the transparent border, adds a margin (`--margin`, a share
of the longer side, default 0.04) and, with `--size`, centers and scales the picture to exactly
that size. The result gives the scale and offset, should a point need mapping back to the source.
The margin is from 0 to 1, and a size is whole numbers within the image caps
([`limits.md`](limits.md)); so is the area the picture takes at that size's shape, which a very
long, thin size would make huge. `crop`'s box, room and size are bounded the same way. What
passes a bound is refused by name before anything is allocated for it.

**`crop`** cuts a close-up: the box, with room around it (`--pad`: pixels, or a share of the box
below 1; default 0.15), widened to the shape of `--size` and enlarged to it. The box is kept
inside the picture where it fits. Next to the close-up it writes a **crop record**
(`face.crop.json`: the source, its canvas size, the box and the close-up's size), which puts a
layer split from the close-up back in its place.

**The set** is a folder with `layerset.json`:

```json
{
  "original": "base.png",
  "layers": [
    { "file": "hair-back.png", "name": "Hair back", "role": "hairBack" },
    { "file": "body.png", "name": "Body", "role": "body" },
    { "file": "iris-l.png", "name": "Iris L", "role": "irisL", "group": "Head/Eye L", "crop": "face.crop.json" },
    { "file": "mouth-open.png", "name": "Mouth open", "role": "mouth", "group": "Head", "visible": false }
  ]
}
```

Layers run bottom to top. A file is on the original's canvas (the same size), or it is a
close-up's layer with `crop` (a crop record) or `box` (`{x, y, width, height}` on the canvas),
and is brought back to that box's size. Files are named relative to the folder, without `..`.
A box is in whole pixels (fractions are rounded), at most an image's size, and no farther from
the canvas than 16,384 pixels. Every field is checked: a wrong type, an `opacity` outside 0 to 1
or a `blendMode` that is not a blend mode's name refuses the set, naming the layer and the field,
as does a crop record that lacks its canvas, box or size.
Three fields cut a layer when the set is read, and `assemble` writes the result:

- `keep` (a box on the canvas): only that area of the file is kept. One file that holds both
  eyes is listed twice, once per side; a variant that came back as a whole picture, changed in
  one place, is cut to that place (a file with `keep` may be a whole picture; without it, `opaque`
  is reported).
- `feather` (pixels, 0 to 256, with `keep`): the cut's edge fades out over that many pixels
  inside the area, so that a patch of skin around a mouth does not end in a line.
- `without` (names of other layers): their pixels, with a few pixels around them, are removed
  from this layer. It is the fix for `duplicate`: hair that is also in another layer, taken out
  of the one below.

`visible: false` keeps a layer out of the comparison with the original (a mouth variant).
`feather` without `keep` is refused; `without` takes every layer as it was read, so the list's
order does not matter, and two layers each without the other are refused. `opacity`, `blendMode`
and `clipped` pass through to the import. Roles: `hairBack`, `body`,
`clothes`, `face`, `hairFront`, `hairStrand`, `accessory`, `eyeL`, `eyeWhiteL`, `irisL`,
`highlightL`, `lashesL`, `browL`, `armL`, `legL` (and `R`; «L» is the character's own left, the
picture's right), `mouth`, `nose`, `skirt`, `other`.

**`check`** reads the set and reports findings, each with its layer, a severity and what to do;
it exits with 1 when one is an error. `--overlay` writes the layers together over the original:
the original's pixels that are in no layer in red, layer pixels outside the original in blue,
pixels of another color than the original's in yellow.

| Finding | Severity | Meaning |
|---|---|---|
| `file`, `name` | error | a file is missing; two layers have one name |
| `role` | warning | a role the checks do not know |
| `size` | error | not the original's size (or not its close-up's shape): rescaled or cropped on the way. A layer of the right shape is scaled back for the other checks |
| `opaque`, `empty` | error | no transparent pixels (a whole picture, or a flat background); nothing in it |
| `wholePicture` | error | 95 % or more of the original is in this one layer (a clothed body without its hair is most of a picture, and passes) |
| `canvasBounds` | warning | the layer reaches all four edges of the canvas |
| `leftovers` | warning | specks apart from the layer's pieces (islands below 12 pixels, or 0.05 % of its largest piece), with their boxes |
| `haze` | warning | more than a fifth of its pixels are nearly transparent, and they are many (0.1 % of the canvas): a small part that is mostly soft edge does not count |
| `shifted` | error | where it is visible, it fits the original better moved; `details.offset` is the move (within a pixel for soft edges), searched up to 2 % of the canvas (at least 8 pixels). A small, even drift in color does not count |
| `mismatch` | warning, error above 40 % | more than 15 % of its visible pixels differ from the original, and moving does not help |
| `outside` | warning, error above 10 % | it shows where the original has nothing (beyond a few pixels of its outline) |
| `crownRing` | as `outside` | the same for the back hair, mostly at the crown: it is larger than the head there |
| `uncovered` | warning from 0.1 %, error from 1 % | pixels of the original that no layer covers, with the largest gaps' boxes |
| `differs` | warning | places where the layers together have another color than the original, not explained by a `shifted` or `mismatch` layer: a part that is in no layer, painted over below. Thin lines along outlines (a layer one pixel off, a softer edge) do not count |
| `duplicate` | warning | two layers hold the same picture where nothing solid lies between them: a double when one moves. Two layers of one flat color overlapping are reported too; the tool cannot tell those apart |
| `inside` | error | by role: an eye, the mouth or the nose not inside the face (or the body, without a face layer); an iris not on its eye; a highlight or lashes away from theirs |
| `side`, `order` | warning | «L» to the left of «R» in the picture; a list that is not bottom to top for its roles |

A color differs when a channel is more than 40 of 255 apart (`colorTolerance`). The comparison is
of pixels, not of drawing: a layer redrawn in another hand at the same place and colors passes.
The thresholds were set on generated art, on the same art softened, tinted and nudged by a pixel
in code, and then on one real run: a character generated and split into fourteen layers by an
agent's built-in image generation ([illustration.md](illustration.md#what-is-known-and-how)).
That run moved `wholePicture` and `haze`. One run is not many; expect to look at warnings.

**`assemble`** writes the set as a PNG folder with `layers.json` («Importing art», above, reads
it): each layer trimmed, at its canvas position, with its name, group, visibility and order. A
set with errors is refused unless `--allow-errors`; a folder that holds other files is refused
unless `--force`. Assembling again into the same folder replaces the layers, and `art.reimport`
then brings the changes into a project whose rig stays.

## Editing meshes

All of these are ordinary commands. They keep every keyform valid: a new
vertex is placed, in each keyform, by its barycentric weights in the old mesh,
so deformation carries over. Glue pairs follow their vertices, and pairs on
removed vertices are dropped (the result says how many).

| Command | Effect |
|---|---|
| `mesh.setTopology` | new uv and triangles. Vertices at the same uv as before keep their positions exactly; the rest are interpolated, or extrapolated outside the old mesh |
| `mesh.addVertices` | split the triangle (or edge) each point falls in; indices of existing vertices do not change |
| `mesh.deleteVertices` | remove vertices and their triangles, and refill the hole from the ring of neighbors (at the boundary, only if the outline stays simple); later vertices move down in index |
| `mesh.retriangulate` | constrained Delaunay over the current vertices and outline |
| `mesh.flipEdge` | flip the diagonal of a convex quad |
| `mesh.moveUv` | move texture coordinates only |
| `mesh.moveVertices` | move positions in one keyform cell, or all cells |

## From code

```ts
import { Session, MemoryAssetStore, runItems } from '@mochi-maker/core';
import { NodeFileSystem } from '@mochi-maker/core/node';
import { ART_OPERATIONS } from '@mochi-maker/art';

const session = Session.create();
const ctx = { session, assets: new MemoryAssetStore(), fs: new NodeFileSystem() };
const r = await runItems(ctx, 'Import', [{ name: 'art.import', args: { path: 'hana.psd' } }], {
  operations: ART_OPERATIONS,
});
r.itemResults[0]; // { parts, layers, meshes, notes }
r.previews[0];    // { mediaType: 'image/png', data, width, height, description }
```
