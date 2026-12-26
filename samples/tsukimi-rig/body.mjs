// The body's rig: a lean about the hips, a turn, breath, skirt and tie. Returns the deformer the head hangs on.
import { smooth, clamp } from './rig.mjs';
export const BODY = { hip: [1235, 3300], waist: 2480, shoulder: 1250, middle: 1290 };
export const BODY_PARAMS = [
  ['ParamBodyAngleX', 'Body X', -10, 10, 0],
  ['ParamBodyAngleY', 'Body Y', -10, 10, 0],
  ['ParamBodyAngleZ', 'Body Z', -10, 10, 0],
  ['ParamBreath', 'Breath', 0, 1, 0],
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
    (v) => v.ParamBodyAngleZ * 0.4,
  );
  const up = (y) => smooth(BODY.hip[1], BODY.shoulder, y);
  const all = [-200, -200, 2860, 4000];
  rig.warp(
    'Warp_Body',
    'Rotation_Body',
    all,
    16,
    10,
    { ParamBodyAngleX: T3, ParamBodyAngleY: T3 },
    (x, y, v) => {
      const a = v.ParamBodyAngleX / 10,
        b = v.ParamBodyAngleY / 10,
        u = (x - BODY.middle) / 520,
        round = Math.sqrt(1 - clamp(u * u, 0, 0.95)),
        t = up(y);
      return [
        x + a * (34 * t + 16 * round * t) - Math.sign(u) * Math.abs(a) * 7 * t * clamp(Math.abs(u)),
        y - b * (20 * t + 10 * round * smooth(2700, 1700, y) * smooth(900, 1500, y)),
      ];
    },
  );
  // Breath lifts chest, shoulders and with them the head a little.
  rig.warp('Warp_Breath', 'Warp_Body', all, 20, 8, { ParamBreath: [0, 1] }, (x, y, v) => {
    const c = smooth(2450, 1750, y),
      s = v.ParamBreath,
      near = smooth(2450, 1800, y) * (1 - smooth(1500, 1150, y));
    return [x + (x - BODY.middle) * 0.012 * near * s, y - 11 * c * s];
  });
  for (const n of [
    'Blouse',
    'Blouse upper',
    'Arm R',
    'Arm L',
    'Hand R',
    'Hand L',
    'Cuff R',
    'Cuff L',
  ])
    rig.put(n, 'Warp_Breath');
  rig.put('Tie', 'Warp_Breath', { ParamTie: one, ParamTieTip: one }, (x, y, v) => {
    const t = clamp((y - 1290) / 720),
      d = v.ParamTie * 46 * t ** 1.5 + v.ParamTieTip * 26 * t ** 3;
    return [x + d, y - (d * d) / 1400];
  });
  // Legs: the feet stay, the hips follow the body.
  rig.warp(
    'Warp_Legs',
    null,
    [300, 2200, 1900, 2400],
    10,
    6,
    { ParamBodyAngleX: T3, ParamBodyAngleZ: T3 },
    (x, y, v) => {
      const t = smooth(4368, 2900, y);
      return [x + t * (v.ParamBodyAngleX * 0.6 + v.ParamBodyAngleZ * 0.7), y];
    },
  );
  rig.put('Legs', 'Warp_Legs');
  rig.warp(
    'Warp_Skirt',
    'Warp_Body',
    [-160, 2300, 2780, 1500],
    8,
    12,
    { ParamSkirt: one, ParamSkirtTip: one },
    (x, y, v) => {
      const t = clamp((y - BODY.waist) / 1100),
        side = (x - BODY.hip[0]) / 1230;
      const d = v.ParamSkirt * 34 * t ** 1.3 + v.ParamSkirtTip * 26 * t ** 2.6;
      return [x + d, y - side * d * 0.55 * t];
    },
  );
  [1, 2, 3, 4].forEach((k) => rig.put(`Skirt ${k}`, 'Warp_Skirt'));
  return 'Warp_Breath';
}
