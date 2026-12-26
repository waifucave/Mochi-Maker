// The body's rig: a lean about the hips, a turn, breath, skirt and tie. Returns the deformer the head hangs on.
import { smooth, clamp } from './rig.mjs';
export const BODY = { hip: [1235, 3300], waist: 2480, shoulder: 1250, middle: 1290 };
export const BODY_PARAMS = [
  ['ParamBodyAngleX', 'Body X', -10, 10, 0],
  ['ParamBodyAngleY', 'Body Y', -10, 10, 0],
  ['ParamBodyAngleZ', 'Body Z', -10, 10, 0],
  ['ParamBreath', 'Breath', 0, 1, 0],
  ['ParamShoulder', 'Shoulders', -1, 1, 0],
  ['ParamBob', 'Up and down', -1, 1, 0],
  ['ParamChest', 'Blouse settling', -1, 1, 0],
  ['ParamFlutter', 'Flutter', -1, 1, 0],
  ['ParamFlutterTip', 'Flutter, later', -1, 1, 0],
  ['ParamHemWave', 'Hem wave', -1, 1, 0],
  ['ParamHemWaveLate', 'Hem wave, later', -1, 1, 0],
  ['ParamArmR', 'Arm R', -1, 1, 0],
  ['ParamArmL', 'Arm L', -1, 1, 0],
  ['ParamTie', 'Tie', -1, 1, 0],
  ['ParamTieTip', 'Tie tip', -1, 1, 0],
  ['ParamSkirt', 'Skirt', -1, 1, 0],
  ['ParamSkirtTip', 'Skirt hem', -1, 1, 0],
];
const T3 = [-10, 0, 10],
  one = [-1, 0, 1];
export function bodyRig(rig) {
  rig.turn(
    'Rotation_Body',
    null,
    BODY.hip,
    { ParamBodyAngleZ: T3 },
    (v) => v.ParamBodyAngleZ * 0.32,
  );
  const up = (y) => smooth(BODY.hip[1], BODY.shoulder, y);
  const all = [-200, -200, 2860, 4000];
  rig.warp(
    'Warp_Body',
    'Rotation_Body',
    all,
    16,
    10,
    { ParamBodyAngleX: T3, ParamBodyAngleY: T3, ParamBob: one },
    (x, y, v) => {
      // A turn, not a push: the middle of the chest travels, the outline hardly does, hips and hands stay.
      const a = v.ParamBodyAngleX / 10,
        b = v.ParamBodyAngleY / 10,
        u = clamp((x - BODY.middle) / 430, -1, 1),
        round = Math.sqrt(1 - u * u),
        chest = smooth(2650, 1900, y),
        head = smooth(1330, 1080, y),
        near = 0.115 * b * up(y), // leaning towards the viewer she comes closer, so larger
        knees = smooth(4300, 3300, y);
      return [
        x +
          a *
            chest *
            (64 * round * (1 - 0.6 * head) - 14 * Math.abs(u) * Math.sign(u) * Math.sign(a || 1)) -
          (x - BODY.middle) * (near + 0.008 * v.ParamBob * up(y)),
        y -
          v.ParamBob * (44 * knees + 26 * up(y)) - // knees give, and the body stretches a little
          (y - 2400) * near -
          b * 135 * up(y) -
          a * u * 26 * chest * smooth(2300, 1400, y) * (1 - head), // the near shoulder comes lower, the far one higher
      ];
    },
  );
  // Breath lifts chest, shoulders and with them the head a little.
  rig.warp(
    'Warp_Breath',
    'Warp_Body',
    all,
    20,
    8,
    { ParamBreath: [0, 1], ParamShoulder: one },
    (x, y, v) => {
      const c = smooth(2450, 1750, y),
        s = v.ParamBreath,
        near = smooth(2450, 1800, y) * (1 - smooth(1500, 1150, y));
      return [
        x + (x - BODY.middle) * 0.022 * near * s,
        y - 38 * c * s - v.ParamShoulder * 72 * smooth(1950, 1350, y) * smooth(1040, 1230, y),
      ];
    },
  );
  // After a breath the front of the blouse, ruffles and tie with it, gives a little and settles.
  rig.warp(
    'Warp_Blouse',
    'Warp_Breath',
    [560, 940, 1420, 1900],
    16,
    6,
    { ParamChest: one },
    (x, y, v) => [x, y - v.ParamChest * 13 * smooth(1230, 1650, y) * smooth(2380, 1950, y)],
  );
  for (const n of ['Blouse', 'Blouse upper']) rig.put(n, 'Warp_Blouse');
  // The elbows move out and in, shoulders and folded hands stay where they are.
  for (const [s, side, x0, w] of [
    ['R', -1, 480, 1080],
    ['L', 1, 1220, 760],
  ]) {
    const id = `Warp_Arm_${s}`;
    rig.warp(id, 'Warp_Breath', [x0, 960, w, 2800], 14, 4, { [`ParamArm${s}`]: one }, (x, y, v) => {
      const t = Math.sin(Math.PI * clamp((y - 1300) / 1650)) ** 1.4;
      return [x + side * v[`ParamArm${s}`] * 52 * t, y - v[`ParamArm${s}`] * 14 * t];
    });
    for (const n of ['Arm', 'Hand', 'Cuff']) rig.put(`${n} ${s}`, id);
  }
  rig.put('Tie', 'Warp_Blouse', { ParamTie: one, ParamTieTip: one }, (x, y, v) => {
    const t = clamp((y - 1290) / 720),
      d = v.ParamTie * 62 * t ** 1.5 + v.ParamTieTip * 44 * t ** 3;
    return [x + d, y - (d * d) / 1400];
  });
  // Legs: the feet stay, the hips follow the body.
  rig.warp(
    'Warp_Legs',
    null,
    [300, 2200, 1900, 2400],
    10,
    6,
    { ParamBodyAngleX: T3, ParamBodyAngleZ: T3, ParamBob: one },
    (x, y, v) => {
      const t = smooth(4368, 2900, y);
      return [x + t * (v.ParamBodyAngleZ * 0.3), y - v.ParamBob * 44 * smooth(4300, 3300, y)];
    },
  );
  rig.put('Legs', 'Warp_Legs');
  rig.warp(
    'Warp_Skirt',
    'Warp_Body',
    [-160, 2300, 2780, 1500],
    8,
    12,
    { ParamSkirt: one, ParamSkirtTip: one, ParamFlutter: one },
    (x, y, v) => {
      const t = clamp((y - BODY.waist) / 1100),
        side = (x - BODY.hip[0]) / 1230;
      const d = v.ParamSkirt * 44 * t ** 1.3 + v.ParamSkirtTip * 44 * t ** 2.6;
      const f = v.ParamFlutter * t ** 1.6; // the hem opens and lifts, then falls
      return [x + d + side * f * 60, y - side * d * 0.55 * t - f * (30 + 26 * Math.abs(side))];
    },
  );
  // Every tier is cloth of its own: it lifts and falls after the one above it, and a wave runs along its
  // hem. Two parameters a quarter of a swing apart make the wave travel instead of standing still.
  for (const k of [1, 2, 3, 4]) {
    const at = rig.meshes[`Skirt ${k}`]?.points;
    if (!at) continue;
    const [x0, x1] = [Math.min(...at.map((p) => p[0])) - 60, Math.max(...at.map((p) => p[0])) + 60];
    const [y0, y1] = [Math.min(...at.map((p) => p[1])) - 60, Math.max(...at.map((p) => p[1])) + 60];
    const low = 5 - k; // 1 the uppermost tier, 4 the lowest
    rig.warp(
      `Warp_Tier_${k}`,
      'Warp_Skirt',
      [x0, y0, x1 - x0, y1 - y0],
      6,
      16,
      { ParamHemWave: one, ParamHemWaveLate: one, ParamFlutterTip: one },
      (x, y, v) => {
        const t = clamp((y - y0 - 60) / (y1 - y0 - 120)) ** 1.6;
        const u = (x - BODY.hip[0]) / 1230;
        const phase = 6.5 * u + low * 1.3;
        const wave = v.ParamHemWave * Math.sin(phase) + v.ParamHemWaveLate * Math.cos(phase);
        const turn = v.ParamHemWave * Math.cos(phase) - v.ParamHemWaveLate * Math.sin(phase);
        const size = 16 + 7 * low;
        const f = v.ParamFlutterTip * t * (12 + 9 * low);
        return [x + t * size * 0.8 * turn + u * f * 1.1, y - t * size * wave - f];
      },
    );
    rig.put(`Skirt ${k}`, `Warp_Tier_${k}`);
  }
  return 'Warp_Breath';
}
