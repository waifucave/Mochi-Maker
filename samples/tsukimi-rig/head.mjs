// The head's rig. Everything hangs on layer names and on a few measured points (P), so other art can be put in.
import { headTurn, smooth, clamp } from './rig.mjs';
export const P = {
  head: [1195, 560],
  tilt: -0.18,
  half: [345, 540, 400],
  neck: [1262, 1040],
  chinY: 995,
  eye: { R: { c: [1066, 702], w: 175 }, L: { c: [1381, 640], w: 165 } },
  mouth: [1268, 868],
};
export const PARAMS = [
  ['ParamAngleX', 'Angle X', -30, 30, 0],
  ['ParamAngleY', 'Angle Y', -30, 30, 0],
  ['ParamAngleZ', 'Angle Z', -30, 30, 0],
  ['ParamEyeLOpen', 'Eye L open', 0, 1, 1],
  ['ParamEyeROpen', 'Eye R open', 0, 1, 1],
  ['ParamEyeLSmile', 'Eye L smile', 0, 1, 0],
  ['ParamEyeRSmile', 'Eye R smile', 0, 1, 0],
  ['ParamEyeBallX', 'Eyeballs X', -1, 1, 0],
  ['ParamEyeBallY', 'Eyeballs Y', -1, 1, 0],
  ['ParamBrowLY', 'Brow L', -1, 1, 0],
  ['ParamBrowRY', 'Brow R', -1, 1, 0],
  ['ParamBrowLForm', 'Brow L form', -1, 1, 0],
  ['ParamBrowRForm', 'Brow R form', -1, 1, 0],
  ['ParamMouthForm', 'Mouth form', -1, 1, 0],
  ['ParamMouthOpenY', 'Mouth open', 0, 1, 0],
  ['ParamCheek', 'Blush', 0, 1, 0],
  ['ParamHairFront', 'Fringe', -1, 1, 0],
  ['ParamHairSide', 'Front locks', -1, 1, 0],
  ['ParamHairSideTip', 'Front lock tips', -1, 1, 0],
  ['ParamHairBack', 'Back hair', -1, 1, 0],
  ['ParamHairBackTip', 'Back hair tips', -1, 1, 0],
  ['ParamHairSideL', 'Front lock L', -1, 1, 0],
  ['ParamHairSideTipL', 'Front lock tip L', -1, 1, 0],
  ['ParamHairBackL', 'Back hair L', -1, 1, 0],
  ['ParamHairBackTipL', 'Back hair tips L', -1, 1, 0],
  ['ParamLoose', 'Loose strands', -1, 1, 0],
  ['ParamLooseTip', 'Loose strand tips', -1, 1, 0],
  ['ParamSparkle', 'Light in the eyes', -1, 1, 0],
  ['ParamOrnament', 'Pearls and earrings', -1, 1, 0],
];
const S3 = [-30, 0, 30];
/** A key just above shut, for what only disappears in the last moment. */
export const NEARLY_SHUT = 0.12;
export function headRig(rig, parent = null) {
  const turn = headTurn({ c: P.head, tilt: P.tilt, rx: P.half[0], ry: P.half[1], rz: P.half[2] });
  const has = (n) => n in rig.meshes;
  const K = { ParamAngleX: S3, ParamAngleY: S3 };
  const shift = (x, y, v, lift, flat) => {
    const Y = Math.min(y, P.chinY + 60),
      q = turn(x, Y, v.ParamAngleX * 0.92, v.ParamAngleY * 0.64, lift, flat),
      q0 = turn(x, Y, 0, 0, lift, flat);
    return [q[0] - q0[0], q[1] - q0[1]];
  };
  /** Long things: they leave the head's movement little by little below the chin, the tilt included. */
  const long = (id, rect, rows, cols, lift, flat, hold) =>
    rig.warp(id, parent, rect, rows, cols, { ...K, ParamAngleZ: S3 }, (x, y, v) => {
      const c0 = shift(x, y, v, -30, 0.1),
        c1 = shift(x, y, v, lift, flat),
        f = lift < -100 ? smooth(260, 760, y) : 1;
      const h = hold(y),
        d = [c0[0] + (c1[0] - c0[0]) * f, c0[1] + (c1[1] - c0[1]) * f],
        a = (v.ParamAngleZ / 1.9) * (Math.PI / 180) * h,
        X = x + d[0] * h - P.neck[0],
        Y = y + d[1] * h - P.neck[1];
      return [
        P.neck[0] + X * Math.cos(a) - Y * Math.sin(a),
        P.neck[1] + X * Math.sin(a) + Y * Math.cos(a),
      ];
    });
  long(
    'Warp_HairBack',
    [60, -80, 2340, 3000],
    14,
    8,
    -120,
    0.35,
    (y) => 1 - 0.94 * smooth(700, 2300, y),
  );
  long(
    'Warp_Locks',
    [420, 180, 1620, 1800],
    12,
    8,
    30,
    0.45,
    (y) => 1 - 0.8 * smooth(760, 1800, y),
  );
  long('Warp_Neck', [1000, 700, 520, 600], 10, 6, 0, 0, (y) => 1 - smooth(975, 1120, y));
  // A rotation does not grow with the warp it sits in: leaning in, the head gets its size here.
  const lean = parent ? { ParamBodyAngleY: [-10, 0, 10] } : {};
  rig.turn('Rotation_Head', parent, P.neck, { ParamAngleZ: S3, ...lean }, (v) => ({
    angle: v.ParamAngleZ / 1.9,
    scale: 1 - (0.115 * (v.ParamBodyAngleY ?? 0)) / 10,
  }));
  /** A sheet of the head at one depth. */
  const sheet = (id, rect, rows, cols, lift, flat) =>
    rig.warp(id, 'Rotation_Head', rect, rows, cols, K, (x, y, v) => {
      // The crown's pieces share one depth, whatever they do further down.
      const a = shift(x, y, v, -30, 0.1),
        b = shift(x, y, v, lift, flat),
        f = id === 'Warp_Fringe' ? smooth(120, 420, y) : 1;
      return [x + a[0] + (b[0] - a[0]) * f, y + a[1] + (b[1] - a[1]) * f];
    });
  const box = [560, -60, 1290, 1220];
  sheet('Warp_Ears', box, 6, 6, -45, 0.25);
  sheet('Warp_Face', box, 10, 10, 0, 0);
  sheet('Warp_Features', box, 10, 10, 26, 0);
  sheet('Warp_HairBase', box, 8, 8, -30, 0.1);
  sheet('Warp_Fringe', box, 10, 10, 62, 0.1);
  sheet('Warp_Ornaments', box, 6, 8, 10, 0.4);
  // Face
  for (const n of ['Neck']) rig.put(n, 'Warp_Neck');
  for (const n of ['Ear R', 'Ear L']) rig.put(n, 'Warp_Ears');
  rig.put('Face', 'Warp_Face');
  for (const n of ['Blush R', 'Blush L'])
    rig.put(n, 'Warp_Face', { ParamCheek: [0, 1] }, null, (v) => 0.75 + 0.25 * v.ParamCheek);
  rig.put('Nose', 'Warp_Features');
  // Eyes
  for (const s of ['R', 'L']) {
    const { c, w } = P.eye[s],
      cs = Math.cos(P.tilt),
      sn = Math.sin(P.tilt),
      O = `ParamEye${s}Open`,
      M = `ParamEye${s}Smile`,
      eye = (n) => `${n} Eye ${s}`;
    const loc = (x, y) => [
        ((x - c[0]) * cs + (y - c[1]) * sn) / (w / 2),
        -(x - c[0]) * sn + (y - c[1]) * cs,
      ],
      back = (u, v) => [c[0] + ((u * w) / 2) * cs - v * sn, c[1] + ((u * w) / 2) * sn + v * cs];
    // The shut line hangs a little; smiling lifts it into an arch.
    const lim = (u) => clamp(u, -1.05, 1.05);
    const shut = (u0, sm, u = lim(u0)) => (26 - 14 * u * u) * (1 - sm) + (-6 + 20 * u * u) * sm;
    const top = (u) => -27 + 20 * lim(u) ** 2;
    const lid = (x, y, v) => {
      const [u, q] = loc(x, y);
      const o = v[O],
        sm = v[M] ?? 0;
      return back(u, q + (1 - o) * (shut(u, sm) - top(u)) + o * sm * 3);
    };
    const keys = { [O]: [0, 0.5, 1], [M]: [0, 1] };
    // The eyeball is drawn whole; at rest its upper edge is pushed down to the lash, its lower edge up to the lower lash.
    const m = rig.eyes?.[s],
      near = (o, x) => {
        const k = Object.keys(o).map(Number);
        let best = k[0];
        for (const q of k) if (Math.abs(q - x) < Math.abs(best - x)) best = q;
        return o[best];
      };
    const mid = (o, x) => (near(o, x - 6) + near(o, x) + near(o, x + 6)) / 3;
    const squash = (x, y, v) => {
      const t0 = mid(m.white.top, x),
        b0 = Math.max(t0 + 4, mid(m.white.bottom, x)),
        hi = (mid(m.lash.top, x) + 2 * mid(m.lash.bottom, x)) / 3,
        lo = Math.max(hi + 2, Math.min(b0, mid(m.low.bottom, x) - 2));
      const o = v[O],
        sm = v[M],
        [u] = loc(x, y),
        Y0 = loc(x, hi)[1];
      const line = hi + (shut(u, sm) - top(u)),
        up = hi + (1 - o) * (line - 7 - hi),
        down = lo + (1 - o) * (line - lo) - sm * o * 24 * (1 - 0.6 * u * u);
      const t = clamp((y - t0) / (b0 - t0), -0.15, 1.15);
      return [x, up + (Math.max(down, up + 7) - up) * t];
    };
    // Shut, the eyeball is gone, so that nothing of it shows beside the thin ends of the lash.
    const ball = (v) => (v[O] === 0 ? 0 : 1);
    rig.put(
      eye('White'),
      'Warp_Features',
      { [O]: [0, NEARLY_SHUT, 0.5, 1], [M]: [0, 1] },
      squash,
      ball,
    );
    const G = `Warp_Gaze${s}`;
    rig.warp(
      G,
      'Warp_Features',
      [c[0] - 130, c[1] - 110, 260, 220],
      3,
      3,
      { ParamEyeBallX: [-1, 0, 1], ParamEyeBallY: [-1, 0, 1] },
      (x, y, v) => {
        const dx = v.ParamEyeBallX * 24,
          dy = -v.ParamEyeBallY * 14;
        return [x + dx * cs - dy * sn, y + dx * sn + dy * cs];
      },
    );
    for (const n of ['Iris', 'Pupil', 'Eye light']) {
      if (n === 'Eye light')
        rig.put(
          eye(n),
          G,
          { [O]: [0, NEARLY_SHUT, 1], ParamSparkle: [-1, 0, 1] },
          (x, y, v) => {
            const g = 1 + 0.14 * v.ParamSparkle;
            return [
              c[0] + (x - c[0]) * g + 3 * v.ParamSparkle,
              c[1] + (y - c[1]) * g - 4 * v.ParamSparkle,
            ];
          },
          ball,
        );
      else rig.put(eye(n), G, { [O]: [0, NEARLY_SHUT, 1] }, null, ball);
      if (has(eye(n)) && has(eye('White')))
        rig.tx.mesh.setClip({
          target: rig.meshes[eye(n)].ref,
          masks: [rig.meshes[eye('White')].ref],
        });
    }
    rig.put(eye('Lash upper'), 'Warp_Features', keys, lid);
    rig.put(
      eye('Lid fold'),
      'Warp_Features',
      keys,
      (x, y, v) => {
        const d = 14 * (1 - v[O]);
        return [x, y + d];
      },
      (v) => 0.4 + 0.6 * v[O],
    );
    rig.put(eye('Lash lower'), 'Warp_Features', keys, (x, y, v) => {
      const [u, q] = loc(x, y);
      return back(u, q - (1 - v[O]) * 5 - v[M] * v[O] * 22 * (1 - 0.6 * u * u));
    });
    rig.put(eye('Lash closed'), 'Warp_Features', { [O]: [0, 1] }, null, () => 0);
    rig.put(
      `Brow ${s}`,
      'Warp_Features',
      { [`ParamBrow${s}Y`]: [-1, 0, 1], [`ParamBrow${s}Form`]: [-1, 0, 1] },
      (x, y, v) => {
        const inner = clamp(((s === 'R' ? 1 : -1) * (x - c[0])) / 90, -1, 1);
        return [x, y - 24 * v[`ParamBrow${s}Y`] + 15 * inner * v[`ParamBrow${s}Form`]];
      },
    );
  }
  // Mouth: one shape, lower part falls; form lifts or lowers the corners.
  const [mx, my] = P.mouth,
    mk = { ParamMouthOpenY: [0, 0.5, 1], ParamMouthForm: [-1, 0, 1] };
  const corner = (x, f) => -f * (f > 0 ? 15 : 11) * clamp(((x - mx) / 28) ** 2, 0, 1.6) + f * 5;
  const wide = (x, v) =>
    mx +
    (x - mx) *
      (1 + (v.ParamMouthForm > 0 ? 0.5 : 0.12) * v.ParamMouthForm + 0.12 * v.ParamMouthOpenY);
  const cave = (x, y, v) => {
    const o = v.ParamMouthOpenY;
    const t = clamp((y - 838) / 60, -0.2, 1.4);
    return [
      wide(x, v),
      my - 4 * o + corner(x, v.ParamMouthForm) * (1 - 0.6 * t) + t * (2 + 62 * o),
    ];
  };
  for (const n of ['Mouth inside'])
    rig.put(n, 'Warp_Features', mk, cave, (v) => clamp(v.ParamMouthOpenY * 4));
  for (const n of ['Tongue', 'Teeth upper']) {
    rig.put(
      n,
      'Warp_Features',
      mk,
      (x, y, v) => cave(x, n === 'Tongue' ? y : 838 + (y - 838) * 1.2, v),
      (v) => clamp(v.ParamMouthOpenY * 3 - 0.3),
    );
    if (has(n) && has('Mouth inside'))
      rig.tx.mesh.setClip({ target: rig.meshes[n].ref, masks: [rig.meshes['Mouth inside'].ref] });
  }
  rig.put(
    'Lip lower',
    'Warp_Features',
    mk,
    (x, y, v) => [wide(x, v), y + 56 * v.ParamMouthOpenY + corner(x, v.ParamMouthForm)],
    (v) => 1 - 0.5 * v.ParamMouthOpenY,
  );
  rig.put(
    'Mouth line',
    'Warp_Features',
    mk,
    (x, y, v) => [wide(x, v), y + 9 * v.ParamMouthOpenY + corner(x, v.ParamMouthForm)],
    (v) => 1 - clamp(v.ParamMouthOpenY * 2),
  ); // the open mouth has its own outline
  // Hair: every lock swings from its root, more toward the tip.
  const swing = (n, param, dep, y0, y1, amp, tipParam, tipAmp = 0, order) =>
    rig.put(
      n,
      dep,
      order
        ? { [param]: [-1, 0, 1], ParamAngleX: S3 }
        : tipParam
          ? { [param]: [-1, 0, 1], [tipParam]: [-1, 0, 1] }
          : { [param]: [-1, 0, 1] },
      (x, y, v) => {
        const t = clamp((y - y0) / (y1 - y0));
        const d = v[param] * amp * t ** 1.7 + (tipParam ? v[tipParam] * tipAmp * t ** 3.2 : 0);
        return [x + d, y - (Math.abs(d) ** 2 / (y1 - y0)) * 0.35];
      },
      null,
      order,
    );
  // One drawing, many strands: neighbouring strands swing by different amounts, so a mass does not move like a board.
  const strands = (x, w) => 1 + 0.22 * Math.sin(x / w) + 0.1 * Math.sin(x / (w * 0.43) + 1.3);
  const mass = (n, param, dep, y0, y1, amp, tip, tipAmp, w, order) =>
    rig.put(
      n,
      dep,
      tip ? { [param]: [-1, 0, 1], [tip]: [-1, 0, 1] } : { [param]: [-1, 0, 1] },
      (x, y, v) => {
        const t = clamp((y - y0) / (y1 - y0)),
          k = strands(x, w);
        const d = (v[param] * amp * t ** 1.7 + (tip ? v[tip] * tipAmp * t ** 3.2 : 0)) * k;
        return [x + d, y - ((d * d) / (y1 - y0)) * 0.35];
      },
    );
  rig.warp(
    'Warp_LockFlutter',
    'Warp_Locks',
    [420, 180, 1620, 1800],
    10,
    8,
    { ParamFlutter: [-1, 0, 1], ParamFlutterTip: [-1, 0, 1] },
    (x, y, v) => {
      const f = v.ParamFlutter * smooth(700, 1750, y) + v.ParamFlutterTip * smooth(1250, 1900, y);
      return [x + ((x - P.neck[0]) / 420) * f * 34, y - f * 52];
    },
  );
  // Bouncing, the long hair spreads and lifts from the shoulders down.
  rig.warp(
    'Warp_HairFlutter',
    'Warp_HairBack',
    [60, -80, 2340, 3000],
    12,
    8,
    { ParamFlutter: [-1, 0, 1], ParamFlutterTip: [-1, 0, 1] },
    (x, y, v) => {
      const f = v.ParamFlutter * smooth(900, 2800, y) + v.ParamFlutterTip * smooth(1900, 2900, y);
      return [x + ((x - 1230) / 900) * f * 90, y - f * 78];
    },
  );
  mass('Hair back', 'ParamHairBack', 'Warp_HairFlutter', 700, 2800, 130, null, 0, 90);
  for (const s of ['R', 'L'])
    mass(
      `Hair long ${s}`,
      s === 'R' ? 'ParamHairBack' : 'ParamHairBackL',
      'Warp_HairFlutter',
      700,
      2800,
      130,
      s === 'R' ? 'ParamHairBackTip' : 'ParamHairBackTipL',
      130,
      110,
    );
  rig.put('Hair base', 'Warp_HairBase');
  mass('Fringe', 'ParamHairFront', 'Warp_Fringe', 230, 640, 36, null, 0, 45);
  swing('Loose 1', 'ParamHairFront', 'Warp_Fringe', 400, 1000, 60);
  swing('Loose 2', 'ParamHairFront', 'Warp_Fringe', 400, 1000, 60);
  for (const s of ['R', 'L']) {
    mass(
      `Front lock ${s}`,
      s === 'R' ? 'ParamHairSide' : 'ParamHairSideL',
      'Warp_LockFlutter',
      520,
      1750,
      95,
      s === 'R' ? 'ParamHairSideTip' : 'ParamHairSideTipL',
      105,
      60,
    );
    for (const n of [`Bow ${s}`, s === 'R' ? 'Star R' : 'Moon L']) rig.put(n, 'Warp_Ornaments');
    swing(`Ribbon tails ${s}`, 'ParamOrnament', 'Warp_Ornaments', 420, 720, 42);
    swing(`Pearls ${s}`, 'ParamOrnament', 'Warp_Ornaments', 380, 800, 70);
    swing(
      `Earring ${s}`,
      'ParamOrnament',
      'Warp_Ears',
      s === 'R' ? 810 : 710,
      s === 'R' ? 980 : 880,
      58,
      null,
      0,
      (v) => ((s === 'R' ? v.ParamAngleX < 0 : v.ParamAngleX > 0) ? 380 : 500),
    );
    rig.put(`Lid shade ${s}`, 'Warp_Features', { [`ParamEye${s}Open`]: [0, 0.5, 1] }, (x, y, v) => [
      x,
      y + 12 * (1 - v[`ParamEye${s}Open`]),
    ]);
  }
  for (const n of ['Loose 3', 'Loose 4'])
    swing(n, 'ParamLoose', 'Warp_LockFlutter', 520, 1650, 130, 'ParamLooseTip', 150);
  for (const n of ['Loose 5', 'Loose 6'])
    swing(n, 'ParamLoose', 'Warp_HairFlutter', 700, 2800, 180, 'ParamLooseTip', 190);
}
