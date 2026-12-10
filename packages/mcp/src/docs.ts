/** Documentation resources, `mochi://docs/{topic}` (agent API design 3.2). */
import { describeCommand, errorCodes } from '@mochi-maker/core';

/** The stages of the illustration workflow, as docs/illustration.md numbers them. */
export const ILLUSTRATION_STAGES = [
  'Redraw in the pose for rigging',
  'Prepare the base image',
  'Split into a few big layers',
  'Split only what must move',
  'Assemble',
  'Import',
  'Rig',
  'Check',
  'Export',
] as const;

const ILLUSTRATION = `# From one illustration to a model

You split a flat character illustration into transparent layers with an image model of your own,
and Mochi Maker checks, imports, rigs, renders and exports. Mochi Maker calls no image model and
no network: the model, its key and its cost are yours and the person's. docs/illustration.md in
the repository is the long form of this page.

Your image tool: use the image generation built into your own harness if it has one; else an
image tool the person has connected (an MCP server of an image service, for one). With neither,
stop and tell the person the workflow needs one. Never ask for an API key and never call a
per-image API on your own. The tool must take a picture as input and give back a PNG you can
save; if it cannot return a transparent background, remove the background of each result before
checking it.

Rules:
- Try ONE layer and show it before any batch. Before a batch, tell the person how many image
  calls it is and roughly what it costs, and wait for their yes (a whole character: 20 to 25).
- The same request gives different results on different runs: check every result with
  mochi_layers { action: "check" } and look at it. Ask again rather than patch; after three tries
  at one layer, ask the person.
- Try a change of wording on one layer before a batch. If the tool says the budget or quota is
  used up, stop and tell the person; do not retry.
- Keys stay out of files and chat. Use only a picture the person gave you or made for this.
- One transparent layer per call, on the same canvas, at the same position and scale. Do not ask
  for a flat background color to key out.

Work in one folder inside an allowed directory: source.png, base.png, layerset.json, one PNG per
layer, layers/ (assembled), the project, export/.

## 1. ${ILLUSTRATION_STAGES[0]}
The person's picture may be in any pose. A model is built from one: facing front, upright, head
level, eyes open, mouth closed, neutral expression, arms a little away from the body, nothing
important hidden, whole figure or bust as the person wants, no background. If the picture is not
that, ask your image tool to redraw the SAME character in that pose (same face, eyes, hair,
outfit with every detail and color, same style), then compare with the original yourself: same
character, nothing invented, nothing lost, style not drifted. No tool judges this; the prepare
action only reports "lean" when the outline tilts more than 5 degrees. Show the person both
pictures and wait for their yes before splitting anything: the redraw replaces their picture.
Skip the redraw if the pose is already right.

## 2. ${ILLUSTRATION_STAGES[1]}
Remove the background (transparent). If the light on the face is harsh, get two or three softer
candidates (face and neck only) and let the person choose; then remove the background again.
Use a standard size your tool keeps (1024x1024, 1024x1536, 1536x1024; an odd size may come back
in another shape each call) and name it in every request; one call shows whether it holds. Then
mochi_layers { action: "prepare", path: source.png, out: base.png, size: { width, height } }:
it trims, centers and scales to exactly that size, so nothing is rescaled between calls. The
finding "opaque" means the background is still there.

## 3. ${ILLUSTRATION_STAGES[2]}
Four to six, each one call on base.png: back hair as one complete mass (role hairBack), the
character without hair and WITH her clothes on (body; never ask for a bare body: it is refused,
and rightly), front hair (hairFront), accessories (accessory), clothes (clothes) only if they
move apart from the body. Ask:
"Return only <the part>, complete where other things hide it. Everything else fully transparent.
Same place, same size, same canvas; do not move, enlarge, center or crop it. Keep lines and
colors." Write layerset.json: { "original": "base.png", "layers": [{ "file", "name", "role",
"group"? }] }, bottom to top. Check after the first layer and after each one. Then assemble,
import and render once before going on.

## 4. ${ILLUSTRATION_STAGES[3]}
Decide the parameters first; a layer nothing drives is not split. Eyes: white, iris (complete),
highlight, lashes (eyeWhiteL, irisL, highlightL, lashesL and R; L is the character's left, the
picture's right). Brows. Mouth: whole-mouth variants (closed, half open, wide, smile, round), role
mouth, one visible and the others "visible": false; tongue and teeth as separate parts fail. Arms:
ask on the full picture, by region. Skirt, long strands.
Face parts come from a close-up, never from the full picture: mochi_layers { action: "crop",
path: base.png, box, size, out: face.png } writes face.png and face.crop.json; split from
face.png, and give each such layer "crop": "face.crop.json" so it is put back in place. Use a
face close-up (face without features, brows, mouth) and a close-up of both eyes enlarged about
twice (eye parts). A part asked for both eyes at once is listed twice with "keep": { x, y, width,
height } (a canvas area) for each side. A variant that comes back as the whole close-up ("change
only the mouth") is cut with "keep" and "feather": pixels. "without": ["Other layer"] takes
another layer's pixels out of a layer, the fix for duplicate.
What is under a moving part shows: after the eyes and mouth are split, ask for the face without
them, list it as a layer (face) above body and below the eyes, and give body "without":
["Face"] so the head is in one layer only. Cut the close-ups from the hairless body layer, not
from the base.

## 5. ${ILLUSTRATION_STAGES[4]}
mochi_layers { action: "check", path: folder } until no errors; then
mochi_layers { action: "assemble", path: folder, out: folder/layers }.
Findings: opaque, size, wholePicture (not cut out); canvasBounds, leftovers, haze (leftovers in
it); shifted (gives the offset), mismatch, outside, crownRing (does not line up with the
original); duplicate (the same picture in two layers: a double when one moves); inside, side,
order (a part away from where it belongs); uncovered, differs (something of the original is in no
layer). Each names its layer and says what to do.

## 6. ${ILLUSTRATION_STAGES[5]}
mochi_project { action: "new", path } then mochi_import_art { path: folder/layers, options:
{ includeHidden: true } }. Meshes are named after layers (ArtMesh_Iris_L). After a layer changes:
check, assemble into the same folder, mochi_reimport_art; the rig stays.

## 7. ${ILLUSTRATION_STAGES[6]}
Start with mochi_run { label: "Starting rig", commands: [{ name: "rig.starter", args: { path:
folder/layers } }] } (in bridge mode: args { roles: { face: ["@mesh:…"], … } }). By the layers'
roles it makes, with the standard parameter IDs: the body's rotation (ParamBodyAngleZ); the
head's rotation at the neck (ParamAngleZ) and a warp over the head (ParamAngleX, ParamAngleY),
which need a face layer; blink (ParamEyeLOpen, ParamEyeROpen) and gaze (ParamEyeBallX,
ParamEyeBallY) with the iris clipped by the white; the mouth variants by opacity, told apart by
their names: half, open or wide, smile, round (ParamMouthOpenY, ParamMouthForm); hair sway with
physics (ParamHairFront, ParamHairSide, ParamHairBack). Its result's "skipped" says what it left
and why. It is a start: amounts are fixed shares of each part's size, pivots are guessed. Still
by hand: adjusting those, arms, brows, a skirt, breathing (prompts rig_blink and head_angle_x
list steps by hand). One mochi_run per change, then render it.

## 8. ${ILLUSTRATION_STAGES[7]}
mochi_validate { targetVersion: "auto" }; mochi_render at rest (it should be the base image);
mochi_sweep each parameter. Look for: a double outline (the same hair or eye in two layers), a
ring of back hair at the crown, skin or a second eye under a closing eye, gaps where parts part.
Fix layer faults in the layers (ask again, check, assemble, re-import), not in the rig.

## 9. ${ILLUSTRATION_STAGES[8]}
mochi_project { action: "save" }; mochi_export { out, mocVersion: "auto" }. Tell the person what
was split, how many image calls it took, what the checks and renders showed and what is rough.`;

const TOPICS: Record<string, { title: string; text: () => string }> = {
  'getting-started': {
    title: 'Getting started',
    text: () => `# Getting started with Mochi Maker over MCP

1. Open or create a project: mochi_project { action: "open", path } or { action: "new", path, canvas }.
2. Learn the commands: mochi_describe {} lists them; { command: "rig.addBinding" } gives the
   schema, docs, examples and errors; { search: "blend shape" } searches.
3. Read the document: mochi_query { kind: "artMesh", fields: ["uid", "exportId", "name"] }.
4. Change it: mochi_run { label, commands: [{ name, args }] }. A transaction is atomic. Use
   dryRun: true to see the changes and lint results without committing, and expectRevision to fail
   if someone else changed the document meanwhile. Later commands can use earlier results as
   "$n" or "$n.field".
5. Check it: mochi_validate, mochi_evaluate (numbers at a pose, through Mochi2D), mochi_diff.
6. Undo with mochi_undo. Save with mochi_project { action: "save" }. Export with mochi_export.

References in arguments: a UID (mesh_0012), @kind:ExportId (@mesh:ArtMesh_Face) or
@kind~"Display name". Kinds: param, pgroup, part, mesh, warp, rot, deformer, layer, glue, expr,
motion, phys.

Parameters: use the standard IDs and ranges (mochi://standard/parameters) so that apps, motions and
face tracking recognize the model; put ParamEyeLOpen and ParamEyeROpen in the Eye blink group and
ParamMouthOpenY in Lip sync (meta.setStandardGroups). Parameter groups: mochi://standard/parameter-groups.

Look at the model with mochi_render, mochi_sweep and mochi_diff { visual: true }.`,
  },
  spaces: {
    title: 'Coordinate spaces',
    text: () => `# Coordinate spaces

- Without a deformer, positions are canvas pixels, x right and y down.
- Inside a warp, positions are (u, v) in 0–1 over the warp's grid.
- Inside a rotation, positions are canvas pixels relative to the rotation's origin.
- A blend shape's position and grid deltas are offsets in the same space as the target's points.
- mochi_evaluate reports bounds and vertices in canvas pixels, y down, at the given pose.`,
  },
  'blend-shapes': {
    title: 'Blend shapes',
    text: () => `# Blend shapes

A blend shape adds w·s to a target's normal result. s interpolates the blend shape's deltas over a
blend-shape parameter (param.create with type "blendShape"); w is the minimum of its constraint
curves, or 1. The base key's delta is always zero.

1. param.create { exportId: "ParamSmile", min: 0, max: 1, default: 0, keys: [0, 1], type: "blendShape" }
2. blendShape.add { target, parameter }
3. blendShape.set { target, parameter, key: 1, values: { positions: [[dx, dy], ...] } }
4. Optional: blendShape.setConstraints { target, parameter, constraints: [{ parameter, points }] }

Version 4 files carry only position and grid deltas on meshes and warps. Rotations, parts,
opacity, draw order and colors need version 5.`,
  },
  'export-versions': {
    title: 'Export versions',
    text: () => `# Export versions

- Version 5 is the default. Version 4 adds colors and position-only blend shapes over version 3.
- mochi_export { mocVersion: "auto" } picks the lowest version that carries the model, never below
  the project's minimum (project.setExportSettings minimumVersion).
- A version that cannot carry the model is refused; each problem names the object, what needs the
  higher version, and a fix.`,
  },
  'illustration-to-model': {
    title: 'From one illustration to a model: splitting into layers with an image model',
    text: () => ILLUSTRATION,
  },
  errors: {
    title: 'Error codes',
    text: () =>
      `# Error codes

Every error has a stable \`code\`, a \`category\` from the bridge protocol's set
(invalid_arguments, unknown_command, forbidden, no_project, rate_limited, failed), a message that
says what to do, and often \`fixes\`: a command to run first ({ command, args }) or a replacement
value ({ replace: { path, value } }).

${errorCodes()
  .map((e) => `- **${e.code}**: ${e.meaning}`)
  .join('\n')}`,
  },
};

export function docTopics(): { name: string; title: string }[] {
  return Object.entries(TOPICS).map(([name, t]) => ({ name, title: t.title }));
}

export function docText(topic: string): string | undefined {
  if (topic.startsWith('commands/')) {
    try {
      const d = describeCommand(topic.slice('commands/'.length));
      return JSON.stringify(d, null, 2);
    } catch {
      return undefined;
    }
  }
  return TOPICS[topic]?.text();
}
