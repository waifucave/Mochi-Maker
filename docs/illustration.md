# From one illustration to a model

A workflow for an agent: start from a single flat character illustration, split it into layers
with an image model, bring the layers into Mochi Maker, rig them, check the result by renders, and
export a model.

**Who does what.** The image model is the agent's own tool. Mochi Maker has no image model in it,
no provider's SDK, no key and no network call; it never sees the model. What Mochi Maker adds are
the tools around the splitting, which make each stage checkable and repeatable
(`mochi-maker layers …`, the MCP tool `mochi_layers`, `layers` in `@mochi-maker/api`; reference in
[art.md](art.md#layer-sets-art-split-from-one-illustration)), and everything after it: import,
rigging, renders and export. Any image model that can take a picture and return a **transparent
layer** works.

The MCP server gives the short form of this page as the resource
`mochi://docs/illustration-to-model`, and the prompt `illustration_to_model` starts it.

## Your image tool

Mochi Maker gives the instructions and the checks; **you generate the images with what your own
harness has.** Look, in this order:

1. **Image generation built into your harness.** Some agents can make and edit images
   themselves, as part of the person's plan. Use that.
2. **An image tool the person has connected,** for example an MCP server of an image service
   they subscribe to. Use that.
3. **Neither:** stop and tell the person that this workflow needs an image tool, and that they
   can connect one. Do not ask for an API key, and do not call an image API on your own: a
   per-image API bills every call, and that is the person's decision to make, not yours.

What the tool must do: take a picture as input (the base image, or a close-up), follow a request
about it, and give back a PNG you can save into the working folder. It should return a
**transparent** background. If yours cannot, there is one more step per layer: remove the
background of what comes back, with the same tool or another, before `check`, which reports
`opaque` for a layer that still has one. Find out with the first layer, before any batch.

## Before you start

**The person decides, and pays.** Image calls cost money and time.

- Try **one layer** before any batch, and show it.
- Before a batch, say **how many calls** it is and **what it will cost, roughly**, and wait for
  the person's yes. A whole character is about 20 to 25 calls (the budget is at the end).
- Prefer a tool the person's plan already covers over one that bills per image. Either way, the
  number of calls is theirs to approve: a plan has limits too.
- Keys stay out of files, commands and chat. If your image tool needs one, the person sets it up
  in the tool; you never handle it.
- Use only an illustration the person gave you or made for this, and say so if you are not sure
  it is theirs to use.

**The same request gives different results on different runs.** So nothing a model returns is
trusted until it is checked, every time, and a bad result is asked for again rather than patched
around. After three tries at one layer, stop and ask the person: change the request, change the
plan (keep that part unsplit), or paint it by hand. Try every change of wording on one layer
before using it for several. If the tool says the budget or the quota is used up, stop at once
and tell the person; do not retry.

**A working folder** holds everything, inside a directory the agent may use:

```
work/
  source.png          the illustration as given
  posed.png           stage 1: redrawn in the pose for rigging, approved by the person
  base.png            stage 2: prepared; every layer is checked against it
  layerset.json       the layers, bottom to top (stages 3 and 4)
  hair-back.png …     one file per layer, as returned
  face.png            a close-up, with face.crop.json next to it (stage 4)
  layers/             stage 5: assembled for import
  Character.mochi/    stage 6: the project
  export/             stage 9
```

## 1. Redraw in the pose for rigging

The picture a person brings is rarely ready to rig: the character is turned, leaning, sitting,
mid-gesture, or half hidden behind something. A model is built from one pose, the one everything
else moves away from. So the first step is to have the image tool **redraw the same character in
that pose**, and only then to go on.

**The pose:**

- facing front, standing upright, the head level, the shoulders square;
- eyes open and looking ahead, mouth closed, a neutral or mild expression;
- arms hanging a little away from the body, so that arms and body can be told apart, hands
  visible, fingers relaxed;
- nothing important hidden behind a hand, an object or hair blown across the face; props put
  down;
- the whole figure, or the upper body down to the hips for a bust-up model: ask the person which
  they want before the call;
- even, plain lighting, and no background.

**What to ask for,** with the person's picture as the input, in your own words, along these
lines:

> Redraw this same character in a neutral standing pose for rigging: facing the viewer straight
> on, upright, head level, eyes open and looking ahead, mouth closed, arms hanging slightly away
> from the body. Keep the character exactly: the same face and eye shape and colors, the same
> hairstyle and hair color, the same outfit with every detail and color, the same drawing style
> and line work. Show the whole figure from head to feet, nothing cropped, nothing hidden.
> Transparent background.

If the picture already is that pose, skip the call and say so: every redraw loses a little of
the original.

**What to check in what comes back.** No tool can judge this for you; look, side by side with
the person's picture:

- Is it the same character? The face, the eye shape and color, the hairstyle and its color.
- Is the outfit the same, piece by piece and color by color? Nothing invented (an added
  ribbon, other shoes), nothing lost (a hair clip, a pattern, a logo, an earring).
- Is the style the same: line weight, shading, proportions? A redraw tends to drift toward the
  tool's own style, and to make a character look older or younger.
- Is the pose right: front, upright, arms clear, both hands and both feet (or the bust's edge)
  in the picture, the face not covered?

`prepare` (next stage) reports one thing about the pose that can be measured, and only that:
`lean`, when the figure's outline tilts more than 5° from upright. It cannot see which way a
figure faces or whether an arm is clear.

**The person approves the redrawn picture before anything is split.** It replaces theirs as the
source of the model, and it is their character. Show both pictures, say what changed that you
can see, offer two or three candidates if the first is not right, and wait for their yes. If no
redraw keeps the character, stop and say so; the alternative is that the person or an artist
draws the pose.

## 2. Prepare the base image

The base image decides most of the quality: every layer is cut from it and checked against it.

Start from the picture of stage 1 (`posed.png`, or the person's own if it was already in the
pose).

1. **Remove the background.** The picture must be the character alone on a transparent
   background. Use the image model, or any background remover; look at the result on a dark and
   on a light backdrop for a halo.
2. **Soften harsh lighting on the face, if there is any** (a hard shadow across the face, strong
   rim light). Split layers carry their lighting with them, and a shadow that crossed two parts
   breaks when they move. Ask the model for two or three candidates with flatter, even light and
   let the person choose. This changes their picture, so it is their decision. Skip it if the
   light is already even. Ask it to change only the face and the neck, and to keep the shading of
   the clothes and the hair. **Then remove the background again:** relighting tends to bring a
   haze of the old background back.
3. **Fit the canvas to a size your tool keeps.** Many tools return a few standard sizes
   (1024 × 1024, 1024 × 1536, 1536 × 1024) and have no size setting at all. In the trial below, a
   base of an odd size came back in another shape on every call (1199 × 1312 gave 1108 × 1420,
   then 1065 × 1477), and a base of 1024 × 1536, with that size named in the request, came back
   as it was. So prepare the base at a standard size, name the size in every request, and make
   one call to see that it holds, before anything else:

   ```sh
   mochi-maker layers prepare work/posed.png --out work/base.png --size 1024x1536
   ```

   ```json
   mochi_layers { "action": "prepare", "path": "…/work/posed.png", "out": "…/work/base.png",
                  "size": { "width": 1024, "height": 1536 } }
   ```

   It trims the transparent border, adds a small margin, centers the character and scales it to
   the size. It reports `opaque` when the picture has no transparent pixels (the background is
   still there), and warns when it had to enlarge the picture much.

**Check:** `base.png` has the model's size; the character is whole, with room around it; the
person has seen it and agrees it is the picture to build from.

## 3. Split into a few big layers

Fewer layers line up better. With many layers, outlines drift apart and the drawing style changes
from one to the next. Start with **four to six**:

| Layer | Role | What to ask for |
|---|---|---|
| Back hair | `hairBack` | all hair behind the head and shoulders, as **one complete mass**, painted also where the head hides it |
| Body | `body` | the character **without her hair and with her clothes on**: head, face, neck, clothes, hands; the scalp painted as skin where the hair was, the clothes completed where hair covered them |
| Clothes | `clothes` | only if the clothes will move apart from the body: then the clothes, complete, as their own layer |
| Front hair | `hairFront` | the hair in front of the face: bangs and side locks |
| Accessories | `accessory` | ribbons, hats, glasses, only if the picture has them |

**One transparent layer per call, on the same canvas, at the same position and scale.** Give the
model `base.png` and ask, in your own words, along these lines:

> This is a character on a transparent background. Return only *the back hair*: all of the hair
> that is behind the head and the shoulders, as one complete shape, painted also where the head
> covers it. Everything else must be fully transparent. Keep it exactly where it is in the
> picture and at the same size, on the same canvas; do not move it, enlarge it, center it or crop
> it. Keep the line work and the colors as they are.

**Never ask for a bare body.** A request for the body without its clothes is refused by image
tools for a character like this, and should be. The body layer keeps its clothes; nothing in a
rig needs what is under them.

Do not ask for «everything else in one flat color» to key out afterwards: that was unreliable.
Ask for transparency, and use a model and a setting that return an alpha channel.

List what comes back in `layerset.json`, bottom to top:

```json
{
  "original": "base.png",
  "layers": [
    { "file": "hair-back.png",  "name": "Hair back",  "role": "hairBack" },
    { "file": "body.png",       "name": "Body",       "role": "body" },
    { "file": "clothes.png",    "name": "Clothes",    "role": "clothes" },
    { "file": "hair-front.png", "name": "Hair front", "role": "hairFront", "group": "Head" }
  ]
}
```

**Check after the first layer, and again after each one:**

```sh
mochi-maker layers check work --overlay work/overlay.png
```

```json
mochi_layers { "action": "check", "path": "…/work" }
```

The report names each problem and its layer; the overlay shows the layers together over the
original, with what no layer covers in red, what lies outside the original in blue and what
differs in yellow. Until every layer is in, `uncovered` is expected, and so are `mismatch` and
`differs` for a lower layer where an upper one is still to come (the back hair alone «differs»
all over the face); the rest should be clean.

| Finding | What happened | What to do |
|---|---|---|
| `opaque` | no transparent pixels: a whole picture, or a flat background | ask again for a transparent layer |
| `size` | not the base's size: rescaled or cropped on the way | fix stage 2.3; ask again |
| `wholePicture` | nearly the whole character is in the layer | ask again, naming what must not be in it |
| `canvasBounds`, `leftovers`, `haze` | bounds are the whole canvas, specks, a faint veil | look at it on a dark backdrop; erase, or ask again |
| `shifted` | fits the original better moved by (x, y) | ask again on the same canvas; or move it back by that offset |
| `mismatch` | its visible pixels differ and moving does not help: redrawn, enlarged, recolored | compare with the base; ask again |
| `outside` | shows where the original has nothing | too large or out of place; ask again |
| `crownRing` | the back hair is larger than the head at the crown: it shows as a ring behind the front hair | ask for the back hair at the original's outline, or trim it |
| `duplicate` | the same picture is in two layers: a double outline when one moves | keep it in one (stage 4, «the layer below») |
| `uncovered`, `differs` | the original has something that is in no layer | a layer is missing or cut too tight |

Two findings have a fix in the set itself, without another call. For `duplicate`, name the
upper layer in the lower one's `"without"`, and its pixels are taken out:
`{ "file": "hair-back.png", "name": "Hair back", "role": "hairBack", "without": ["Tail L", "Tail R"] }`.
For `crownRing`, trim the back hair inward at the crown in an image tool; the back hair's top
belongs inside the front hair's.

Also look yourself: the tools compare pixels, not drawing. Is the line weight the same in every
layer? Did a face come back with other eyes?

**Assemble and import the big layers now** (stages 5 and 6) and render them once, before
splitting further. Problems are cheapest here.

## 4. Split only what must move

A layer that nothing will drive should not be split. Decide the parameters first, then the
layers they need:

| To move | Layers | Roles |
|---|---|---|
| Blink, gaze | per eye: white, iris (complete), highlight, lashes and lid line | `eyeWhiteL`, `irisL`, `highlightL`, `lashesL` (and `R`) |
| Brows | each brow | `browL`, `browR` |
| Mouth | whole-mouth variants: closed, half open, wide, smile, round | `mouth`, one visible, the others `"visible": false` |
| Arms | each arm that will swing | `armL`, `armR` |
| Skirt, long hair | the skirt; each long strand or tail | `skirt`, `hairStrand` |

«L» is the character's own left, which is the right of the picture.

**Face, eyes and mouth come from close-ups,** never from the full picture: asked for «the face
only» on the full picture, a model tends to blow the face up to the whole canvas. Cut the
close-up with the tool, which records where it came from:

```sh
mochi-maker layers crop work/base.png --box 380,210,260,240 --size 1024x1024 --out work/face.png
```

```json
mochi_layers { "action": "crop", "path": "…/work/base.png", "out": "…/work/face.png",
               "box": { "x": 380, "y": 210, "width": 260, "height": 240 },
               "size": { "width": 1024, "height": 1024 } }
```

It adds room around the box, widens it to the size's shape and enlarges it. Give the model
`face.png` and ask for one layer per call, as before («return only the iris of the eye on the
right of the picture, complete, also the part the lids cover; everything else transparent; same
place, same size»). Name the close-up's record on each layer split from it, and the tool puts the
layer back on the base's canvas:

```json
{ "file": "iris-l.png", "name": "Iris L", "role": "irisL", "group": "Head/Eye L", "crop": "face.crop.json" }
```

Cut the close-ups from **the body layer, which has no hair**, not from the base: bangs cover
brows and eyes, and the parts come back cut by them. Use two close-ups: **the face** (for the face without its features, the brows and the mouth),
and **both eyes together, enlarged about twice** (for the whites, irises, highlights and lashes;
eye parts cut from the face close-up come back soft). An eye part can be asked for both eyes at
once, which halves the calls: list the file twice and keep one side of the canvas in each:

```json
{ "file": "iris.png", "name": "Iris L", "role": "irisL", "crop": "eyes.crop.json", "keep": { "x": 512, "y": 0, "width": 512, "height": 1536 } },
{ "file": "iris.png", "name": "Iris R", "role": "irisR", "crop": "eyes.crop.json", "keep": { "x": 0, "y": 0, "width": 512, "height": 1536 } }
```

Ask for each part **complete**: the white as the whole eyeball, also under the iris and the lid;
the iris as a whole disc, also under the upper lid.

**Mouth interiors fail.** Tongue and teeth as separate parts do not come back usable. Ask for the
**whole mouth** in each shape instead, each a layer of its own in the same place: closed, half
open, wide open, smile, round. One is visible (the one the picture has); the others are listed
with `"visible": false`, and the rig shows one at a time.

A variant can also be asked for as an edit of the close-up: «keep everything identical, change
only the mouth: wide open». What comes back is the whole close-up, not a layer; cut the mouth out
of it in the set, with a soft edge so that the skin around it does not end in a line:
`"crop": "face.crop.json", "keep": { the mouth's box on the canvas }, "feather": 12`. Its skin may
be a shade off the face's; look at the variant over the face before relying on it. The same works
for eye variants (closed, smiling). An alternative for the open mouth is two layers, the inside
as a plain dark shape without teeth or tongue and the lips over it; it has not been tried here.

**Arms** asked for alone often come back as an enlarged fragment. Ask on the full picture, by
region: «return only the arm on the left of the picture, from the shoulder to the fingertips,
complete where the body covers it». What has worked better: ask first for the body **without**
its arms (the sides and shoulders painted where the arms were), then take each arm from the
whole picture by its area (`"file": "base.png", "keep": { the arm's box }`), which includes what
is around the arm in that box, so it suits an arm that stands clear of the body.

**Hair in more pieces, later.** A model looks alive mostly through its hair. Once the big layers
hold, the hair can be split further, each piece complete where others hide it and each with its
own sway: the back mass, the bangs, the side locks, long tails.

**The layer below.** When a part moves, what is under it shows. After splitting eyes and mouth
from the face, the body layer still has them painted on, and `check` reports `duplicate`. Ask for
the layer below again without them («the same face with the eyes and the mouth removed, skin
painted where they were; change nothing else»), from the same close-up, and list it as a layer of
its own (`face`) above `body` and below the eyes, and take it out of the body, so that the head
is in one layer only and turns without a second head behind it:
`{ "file": "body.png", "name": "Body", "role": "body", "without": ["Face"] }`. `duplicate` goes
away; `uncovered` may then show a thin seam at the collar, which the neck's turning hides or
shows, so look at it in the renders. The same goes for an arm cut from the body, and for hair: the same
hair in two layers gives a double outline when the head turns.

**Small eyes are not segmented by color.** Thresholds on color are not reliable for cutting eye
parts out of a small face. Ask the model for each part, from the close-up.

**Check** after each layer. New here: `inside` (an eye outside the face, an iris outside its eye:
it came back at another place or size), `side` (left and right named the wrong way round) and
`order` (the list runs bottom to top: face, eye white, iris, highlight, lashes).

## 5. Assemble

When `check` has no errors, and the warnings are understood:

```sh
mochi-maker layers assemble work --out work/layers
```

```json
mochi_layers { "action": "assemble", "path": "…/work", "out": "…/work/layers" }
```

It writes each layer trimmed, with its position, name, group, visibility and order, as a PNG
folder with `layers.json`. A set with errors is refused (`--allow-errors` overrides, for looking
at a set that is not done). Names matter: meshes are named after their layers (`Iris L` becomes
`ArtMesh_Iris_L`), and a later re-import finds layers by name.

## 6. Import

```sh
mochi-maker new work/Character.mochi
mochi-maker import work/Character.mochi work/layers --include-hidden
```

```json
mochi_project    { "action": "new", "path": "…/work/Character.mochi" }
mochi_import_art { "path": "…/work/layers", "options": { "includeHidden": true } }
```

`includeHidden` gives the hidden mouth variants meshes too; until the rig gives them opacity
keys, every variant is drawn. The canvas takes the base's size; groups become parts; every layer
gets a mesh.

**When a layer changes later** (asked for again, or one more part split off): update the set,
check, assemble into the same folder, and re-import. Meshes and their rig stay
([art.md](art.md#re-importing-changed-art)):

```json
mochi_reimport_art { "path": "…/work/layers" }
```

## 7. Rig

**Start with the starting rig.** One command reads the roles from the assembled set and makes a
first rig from them ([export.md](export.md#a-starting-rig)):

```sh
mochi-maker starter-rig work/Character.mochi work/layers
```

```json
mochi_run { "label": "Starting rig",
            "commands": [{ "name": "rig.starter", "args": { "path": "…/work/layers" } }] }
```

It uses the standard parameter IDs (`mochi://standard/parameters`), so that apps and face
tracking know the model, and makes, each when its layers are there:

| Parameter | Layers | What it makes |
|---|---|---|
| `ParamBodyAngleZ` | body, clothes, limbs, and the head | a rotation at the bottom of the body |
| `ParamAngleZ` | everything of the head | a rotation at the neck (needs a `face` layer) |
| `ParamAngleX`, `ParamAngleY` | the head | a warp over the head inside that rotation |
| `ParamEyeLOpen`, `ParamEyeROpen` | white, iris, highlight, lashes | the lids close; Eye blink group |
| `ParamEyeBallX`, `ParamEyeBallY` | iris, highlight | they move, clipped by the white |
| `ParamMouthOpenY`, `ParamMouthForm` | the mouth variants, by their names | opacity keys: one variant at a time; Lip sync group |
| `ParamHairFront`, `ParamHairSide`, `ParamHairBack` | front hair, strands, back hair | sway, with physics driven by the head |

Through the bridge (`mcp --bridge`), give the roles instead of the path:
`"args": { "roles": { "face": ["@mesh:ArtMesh_Face"], … } }`.

Read its result: `skipped` says what it did not rig and why. Then look (stage 8) and adjust with
the usual commands; it is one undo step if it is not what you want. Each `mochi_run` is one
undoable step: change one thing, render it, then the next.

**Still by hand:**

- **Amounts and pivots.** The starting rig uses fixed shares of each part's size and guesses
  pivots from bounds. Move a rotation's origin or a keyform where the render shows it is off
  (`keyform.moveInCanvas`, `keyform.set`; the prompts `rig_blink` and `head_angle_x` list the
  steps for an eye and a head turn made by hand).
- **Arms** (`ParamArmLA`, `ParamArmRA`): a rotation at each shoulder; where the shoulder is takes
  judgment.
- **Brows** (`ParamBrowLY`, `ParamBrowRY`), **a skirt** (a warp with physics), **breathing**
  (`ParamBreath`: a warp that lifts the chest slightly).
- **Depth in the head turn.** Front hair, face and back hair turn together in one warp; moving
  them by different amounts gives depth.
- **Expressions and motions,** if the person wants them (`expression.create`, the prompt
  `make_motion`).

## 8. Check

Look at the model, pose by pose. This is where a split that passed the pixel checks still shows
its faults.

```json
mochi_validate { "targetVersion": "auto" }
mochi_render   { }
mochi_sweep    { "parameter": "@param:ParamAngleX", "steps": 5 }
mochi_sweep    { "parameter": "@param:ParamEyeLOpen", "around": "@mesh:ArtMesh_Eye_white_L" }
```

- **At rest,** the render should be the base image. Compare them side by side.
- **Head turn and tilt:** a double outline around the hair (the same hair in two layers); a ring
  of back hair above the crown; a gap between head and neck; the face sliding out from under the
  front hair.
- **Blink:** skin or a second eye under the closing eye (the layer below still has the eye); the
  iris showing outside the white (clip it).
- **Mouth:** two mouths at once at a key between variants; a variant that jumps (it was returned
  slightly moved: `check` should have said `shifted`).
- **Hair and physics:** gaps where a strand swings away from the mass behind it.

A fault that comes from the layers is fixed in the layers: ask for the layer again, check,
assemble, `mochi_reimport_art`. Do not rig around it.

## 9. Export

```json
mochi_project { "action": "save" }
mochi_export  { "out": "…/work/export", "mocVersion": "auto" }
```

Report to the person: what was split and how many image calls it took, what the checks and the
renders showed, what is still rough, and where the model is.

## The budget, to state before a batch

| Stage | Calls |
|---|---|
| The pose for rigging: one redraw, or two or three candidates | 1 to 3 |
| Background removal; lighting candidates if needed | 1; 2 or 3 |
| Big layers | 4 to 6 |
| Eyes: four parts each | 8 |
| Brows | 2 |
| Mouth variants | 4 or 5 |
| The layer below, without eyes and mouth | 1 |
| Arms, skirt, strands, as the rig needs | 0 to 6 |
| Asked again (plan for one in four) | 5 or so |

About 20 to 25 calls for a whole character (the run described below took 14, with both eyes per
call and one mouth variant). For the estimate: with a tool that bills per image,
multiply by its price; with one the person's plan covers, say so, and say what limit the calls
count against if you know it. Tell the person the number and the estimate, and wait for their
yes.

## What is known, and how

The method follows the layer-splitting workflow of the open-source project
[lobehub/lobehub-live2d-studio](https://github.com/lobehub/lobehub-live2d-studio) (MIT), which
worked it out on real illustrations with an image model: its stages, what it asks of the model
and the failures it met. The text, the requests and the code here are Mochi Maker's own, and
none of that project's art is used. The facts this workflow rests on come from it and from the
people it cites: one
transparent layer per call on the same canvas works, and keying out a flat color does not; the
base image decides most of the quality; fewer layers line up better; face parts need close-ups;
mouth interiors fail while whole-mouth variants work; the same request gives different results.
The checks are tested on Mochi Maker's own example art, flattened and split again in code, well
and badly, also softened and tinted as a stand-in for a model's output
(`packages/art/test/layerset.test.ts`); no test calls an image model.

**One run from end to end** was made while this was written, by a coding agent with image
generation built into its harness, on a character it generated for the purpose (the pictures are
not in the repository). Fourteen image calls gave a model of fourteen layers:

- one call for the character, with a transparent background from the tool itself;
- three tries at the first layer, the back hair, until the canvas held (stage 2);
- body, front hair and clothes in one call each; the first request for the body was refused
  (stage 3), and the clothes layer was not needed;
- from a face close-up: the face without its features, the mouth, and an open mouth as an edit
  of the close-up, cut out with `keep` and `feather`; a 1024 × 1024 close-up came back at
  1254 × 1254, the same shape, and went back in place;
- from an eye close-up, both eyes per call: whites, irises, highlights, lashes, each listed per
  side with `keep`.

The three big layers together covered 99.7 % of the original, with thin differences along the
hair's edges. The set assembled, imported, took the starting rig, validated and exported; in
the renders the head turns, the eyes close, the gaze moves inside the whites and the mouth
changes to its open variant (through a blend of both halfway). What it did not try: a redraw from
another pose (its character was generated in the pose), lighting candidates, arms, more mouth
variants, a second character.
