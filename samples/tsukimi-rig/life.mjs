// What makes her live: standard groups, physics in several stages, expressions, motions. Only parameter names, nothing of the drawing.
/** Weight of everything that swings: long, slow pendulums, so that hair and cloth flow and do not whip. */
const HEAVY = { length: 7, delay: 0.7, pull: 0.8 };
const P = (n) => `@param:${n}`;
export const EXPRESSIONS = {
  Smile: {
    ParamEyeLSmile: 1,
    ParamEyeRSmile: 1,
    ParamMouthForm: 1,
    ParamCheek: 0.4,
    ParamBrowLY: 0.3,
    ParamBrowRY: 0.3,
  },
  Shy: {
    ParamCheek: 1,
    ParamEyeBallX: -0.6,
    ParamEyeBallY: -0.6,
    ParamMouthForm: 0.4,
    ParamBrowLY: -0.3,
    ParamBrowRY: -0.3,
  },
  Sad: {
    ParamMouthForm: -1,
    ParamBrowLForm: -1,
    ParamBrowRForm: -1,
    ParamBrowLY: 0.2,
    ParamBrowRY: 0.2,
    ParamEyeBallY: -0.5,
  },
  Surprised: { ParamBrowLY: 1, ParamBrowRY: 1, ParamMouthOpenY: 0.45, ParamMouthForm: -0.3 },
  Angry: {
    ParamMouthForm: -0.8,
    ParamBrowLForm: 1,
    ParamBrowRForm: 1,
    ParamBrowLY: -0.6,
    ParamBrowRY: -0.6,
    ParamEyeLOpen: -0.15,
    ParamEyeROpen: -0.15,
  },
  Sleepy: { ParamEyeLOpen: -0.55, ParamEyeROpen: -0.55, ParamBrowLY: -0.2, ParamBrowRY: -0.2 },
};
/** Keys as [seconds, value]; a smooth curve between them. */
const motion = (tx, name, group, duration, loop, curves) => {
  const m = tx.motion.create({
    name,
    group,
    duration,
    fps: 30,
    loop,
    fadeIn: loop ? 1 : 0.4,
    fadeOut: loop ? 1 : 0.5,
  });
  const ref = m?.uid ?? `@motion~"${name}"`;
  for (const [n, keys] of Object.entries(curves))
    tx.motion.setKeys({
      target: ref,
      curve: { target: 'parameter', object: P(n) },
      keys: keys.map(([time, value]) => ({ time, value, interp: 'auto' })),
    });
};
const wave = (T, times, amp, shift = 0, mid = 0) => {
  const k = [];
  const n = times * 4;
  for (let i = 0; i <= n; i++)
    k.push([(T * i) / n, +(mid + amp * Math.sin((Math.PI / 2) * i + shift)).toFixed(4)]);
  return k;
};
const blinks = (T, at) => {
  const k = [[0, 1]];
  for (const t of at) k.push([t, 1], [t + 0.09, 0], [t + 0.14, 0], [t + 0.32, 1]);
  k.push([T, 1]);
  return k;
};
/**
 * Little scenes for the idle: [when, how long the move takes, pose]. A pose holds until the next one; what
 * it does not name goes back to rest. H: head x, y, z; B: body x, y, z; E: eyes x, y; S: shoulders;
 * U: up and down; A: arms right, left; M: smile; O: mouth open; L: smiling eyes; C: blush; R: brows.
 * She stands on her feet: the body turns, leans and breathes, it does not rock from side to side.
 */
const LAUGH = { B: [2, -5, 0], M: 1, O: 0.55, L: 1, C: 0.6, R: 0.5, A: [0.4, 0.4] };
const IDLE = [
  [0, 0.8, { M: 0.2 }],
  [0.9, 0.3, { E: [-1, 0.1], M: 0.2, R: 0.5 }], // the eyes hear something first
  [1.25, 0.5, { H: [-20, 5, 0], B: [-7, 1, 0], E: [-0.7, 0.1], R: 0.6 }],
  [2.3, 0.3, { H: [-21, 11, 5], B: [-7, 2, 0], E: [-0.7, 0.5], R: 1, O: 0.18 }], // hm?
  [3.4, 0.5, { H: [6, -4, 4], B: [4, -2, 0], M: 0.9, R: 0.3 }], // oh, you
  [4.2, 0.24, { H: [6, -18, 3], B: [4, -4, 0], M: 1, L: 0.6 }], // yes, yes
  [4.5, 0.24, { H: [6, 5, 3], B: [4, 0, 0], M: 1, L: 0.6 }],
  [4.8, 0.24, { H: [6, -13, 3], B: [4, -3, 0], M: 1, L: 0.6 }],
  [5.1, 0.35, { H: [5, 2, 2], B: [3, 0, 0], M: 0.7 }],
  [6.1, 0.9, { H: [0, 18, 0], B: [0, 9, 0], S: 1, U: 0.7, A: [1, 1], M: 0.2 }], // a deep breath
  [7.5, 0.8, { H: [0, -11, 0], B: [0, -5, 0], S: -0.9, U: -0.8, A: [-0.4, -0.4], M: 0.5 }],
  [8.8, 0.6, { H: [9, -26, -3], B: [3, -3, 0], E: [0.1, -0.9], R: -0.2 }], // what are the hands doing
  [9.4, 0.25, { H: [9, -26, -3], B: [3, -3, 0], E: [-0.2, -0.9], A: [0.8, -0.3], R: -0.2 }],
  [9.8, 0.25, { H: [8, -24, 2], B: [3, -3, 0], E: [0.2, -0.9], A: [-0.3, 0.8], R: -0.1 }],
  [10.6, 0.6, { H: [-5, -4, 5], B: [-3, -10, 0], E: [0, 0.4], S: 0.4, M: 1, C: 0.6, R: 0.4 }], // comes closer
  [12.0, 0.17, { ...LAUGH, S: 0.7, H: [-4, -9, -5] }],
  [12.17, 0.17, { ...LAUGH, S: -0.2, H: [-4, -3, -5] }],
  [12.34, 0.17, { ...LAUGH, S: 0.7, H: [-4, -9, -5] }],
  [12.51, 0.17, { ...LAUGH, S: -0.2, H: [-4, -3, -5] }],
  [12.68, 0.17, { ...LAUGH, S: 0.7, H: [-4, -9, -5] }],
  [12.85, 0.17, { ...LAUGH, S: -0.2, H: [-4, -3, -5] }],
  [13.02, 0.17, { ...LAUGH, S: 0.7, H: [-4, -9, -5] }],
  [13.19, 0.17, { ...LAUGH, S: -0.2, H: [-4, -3, -5] }],
  [13.4, 0.6, { H: [2, 3, 0], B: [0, 1, 0], M: 0.9, C: 0.4, S: -0.2 }],
  [14.4, 0.2, { H: [2, 8, 0], B: [0, 4, 0], E: [0.9, 0.2], R: 1, O: 0.3, S: 0.5, U: 0.3 }], // oh!
  [14.7, 0.4, { H: [21, 7, 0], B: [7, 3, 0], E: [0.6, 0.2], R: 1, O: 0.25 }],
  [16.2, 0.5, { H: [0, -5, -3], B: [0, -2, 0], M: 0.6, L: 0.3 }],
  [17.1, 0.7, { M: 0.2 }],
];
/** Eyes shut, nodding along to a tune, up and down on her toes, and then a look at the viewer. */
const HUMMING = [
  [0, 0.6, { M: 0.4 }],
  ...[0, 1, 2, 3, 4].flatMap((i) => [
    [0.8 + i * 1.2, 0.3, { H: [i % 2 ? -7 : 7, -17, 0], B: [0, -4, 0], U: -0.9, M: 1, S: -0.4 }],
    [
      1.4 + i * 1.2,
      0.3,
      { H: [i % 2 ? -7 : 7, 8, 3], B: [0, 3, 0], U: 0.7, M: 1, S: 0.5, C: 0.3, A: [0.5, 0.5] },
    ],
  ]),
  [6.9, 0.6, { H: [-4, -5, 5], B: [-2, -9, 0], M: 1, L: 0.5, C: 0.6, R: 0.5, S: 0.4 }],
  [8.6, 0.8, { M: 0.4 }],
];
const HANDLES = {
  H: ['ParamAngleX', 'ParamAngleY', 'ParamAngleZ'],
  B: ['ParamBodyAngleX', 'ParamBodyAngleY', 'ParamBodyAngleZ'],
  E: ['ParamEyeBallX', 'ParamEyeBallY'],
  S: ['ParamShoulder'],
  U: ['ParamBob'],
  A: ['ParamArmR', 'ParamArmL'],
  M: ['ParamMouthForm'],
  O: ['ParamMouthOpenY'],
  L: ['ParamEyeLSmile', 'ParamEyeRSmile'],
  C: ['ParamCheek'],
  R: ['ParamBrowLY', 'ParamBrowRY'],
};
/** The eyes go first, then the head, then the body, last the arms. */
const LATE = {
  E: -0.1,
  R: -0.05,
  H: 0,
  M: 0.03,
  O: 0,
  L: 0,
  C: 0.1,
  S: 0.05,
  U: 0,
  B: 0.1,
  A: 0.15,
};
/** How far the poses above are taken, and how much each part drifts between them. */
const GAIN = { H: 1.15, B: [0.5, 1, 1], S: 1, U: 1, A: 1, E: 1, M: 1, O: 1, L: 1, C: 1, R: 1 };
const DRIFT = { S: 0.06 }; // she stands still between two moves, but never freezes: she breathes
const LIMIT = { H: 29, B: 9.8 };
/**
 * Turns scenes into curves. Every part is a weight on a spring that is pulled towards the pose of the
 * moment: it speeds up and slows down softly, swings a touch past the goal, and flows into the next
 * pose without stopping. The loop is run twice and the second round is kept, so its ends meet.
 */
function act(T, scenes, blink) {
  const curves = {};
  const rate = 240;
  const every = 16; // 15 keys a second
  for (const [handle, names] of Object.entries(HANDLES))
    names.forEach((name, k) => {
      const limit = LIMIT[handle] ?? 1;
      const goals = scenes.map(([at, long, pose]) => ({
        at: at + (LATE[handle] ?? 0),
        w: 4.6 / long,
        value: ([pose[handle] ?? 0].flat()[k] ?? 0) * ([GAIN[handle]].flat()[k] ?? GAIN[handle]),
      }));
      const seed = name.length * 1.7 + k * 2.1;
      const drift = (t) => {
        const w = (2 * Math.PI * t) / T;
        const [a, b, c] = [T / 5.2, T / 3.1, T / 2.1].map((n) => Math.max(1, Math.round(n)));
        return (
          (DRIFT[handle] ?? 0) *
          (0.55 * Math.sin(a * w + seed) +
            0.35 * Math.sin(b * w + 2.3 * seed) +
            0.18 * Math.sin(c * w + 3.7 * seed))
        );
      };
      let [soft, x, v] = [goals[0].value, goals[0].value, 0];
      let w = goals[0].w;
      const keys = [];
      const steps = Math.round(T * rate);
      for (let n = 0; n <= 2 * steps; n++) {
        const t = (n / rate) % T;
        const now = goals.findLast((g) => g.at <= t) ?? goals.at(-1);
        w += ((now.w - w) * 12) / rate;
        soft += ((now.value - soft) * 2.2 * w) / rate; // the pull itself comes on softly
        v += (w * w * (soft - x) - 2 * 0.72 * w * v) / rate;
        x += v / rate;
        if (n >= steps && (n - steps) % every === 0)
          keys.push([
            (n - steps) / rate,
            +Math.max(-limit, Math.min(limit, x + drift(t))).toFixed(3),
          ]);
      }
      keys.at(-1)[0] = T;
      keys.at(-1)[1] = keys[0][1];
      curves[name] = keys;
    });
  curves.ParamBreath = wave(T, Math.round(T / 3.2), 0.5, -Math.PI / 2, 0.5);
  const lids = [[0, 1]];
  for (const b of blink) {
    const [at, shut] = Array.isArray(b) ? b : [b, 0.05];
    lids.push([at, 1], [at + 0.1, 0], [at + 0.1 + shut, 0], [at + 0.32 + shut, 1]);
  }
  curves.ParamEyeLOpen = curves.ParamEyeROpen = [...lids, [T, 1]];
  return curves;
}

/**
 * The idle: she breathes and gives a little in the knees, straight up and down. She does not lean, nod or
 * sway; hair, skirt and blouse follow through the physics, and that is what makes it soft.
 */
function bounce(T, beat, size, blink) {
  const n = Math.round(T * 20);
  const at = (t) => (2 * Math.PI * t) / beat;
  // Up a bit quicker than down, with a small give at the bottom.
  const spring = (t) => (Math.sin(at(t)) + 0.2 * Math.sin(2 * at(t) + 0.7)) / 1.12;
  const curve = (f) =>
    Array.from({ length: n + 1 }, (_, i) => [(T * i) / n, +f((T * (i % n)) / n).toFixed(4)]);
  const late = beat * 0.07; // the shoulders come after the hips
  const eye = [
    [0, 1],
    ...blink.flatMap((s) => [
      [s, 1],
      [s + 0.1, 0],
      [s + 0.15, 0],
      [s + 0.37, 1],
    ]),
    [T, 1],
  ];
  return {
    ParamBob: curve((t) => size.knees * spring(t)),
    ParamBreath: curve((t) => 0.5 + 0.5 * size.breath * Math.sin(at(t - late))),
    ParamShoulder: curve((t) => size.shoulders * spring(t - late)),
    ParamMouthForm: curve(() => 0.35),
    ParamEyeLOpen: eye,
    ParamEyeROpen: eye,
  };
}

export function life(tx) {
  tx.meta.setStandardGroups({
    eyeBlink: [P('ParamEyeLOpen'), P('ParamEyeROpen')],
    lipSync: [P('ParamMouthOpenY')],
  });
  tx.physics.setFps({ fps: 60 });
  // name, how much the body counts, stages [length, mobility, delay, acceleration], outputs [parameter, stage, scale]
  const swing = (name, body, stages, outputs) => {
    let y = 0;
    tx.physics.addSetting({
      name,
      inputs: [
        ['ParamAngleX', 60 - body / 2, 'X'],
        ['ParamAngleZ', 60 - body / 2, 'Angle'],
        ['ParamBodyAngleX', 40 + body / 2, 'X'],
        ['ParamBodyAngleZ', 40 + body / 2, 'Angle'],
        ['ParamBreath', 34, 'Angle'],
        ['ParamAngleY', 26 - body / 6, 'X'],
      ]
        .filter(([, w]) => w > 0)
        .map(([n, weight, type]) => ({ parameter: P(n), weight, type })),
      outputs: outputs.map(([n, particle, scale, weight = 100]) => ({
        parameter: P(n),
        weight,
        type: 'Angle',
        particle,
        scale, // set so that the widest swing of all motions stays just inside the parameter's range
      })),
      particles: [
        { x: 0, y: 0, mobility: 1, delay: 1, acceleration: 1, radius: 0 },
        ...stages.map(([radius, mobility, delay, acceleration]) => ({
          x: 0,
          y: (y += radius * HEAVY.length),
          mobility,
          delay: delay * HEAVY.delay,
          acceleration: acceleration * HEAVY.pull,
          radius: radius * HEAVY.length,
        })),
      ],
      normalization: {
        position: { min: -10, default: 0, max: 10 },
        angle: { min: -10, default: 0, max: 10 },
      },
    });
  };
  swing('Fringe', 0, [[4, 0.95, 0.9, 1.5]], [['ParamHairFront', 1, 3]]);
  // Each side and the loose strands have pendulums of their own length, so nothing swings in step.
  const locks = (name, body, long, [a, b], [near, far]) =>
    swing(
      name,
      body,
      [
        [long, 0.95, 0.85, 1.2],
        [long * 0.9, 0.9, 0.8, 1.2],
      ],
      [
        [a, 1, near],
        [b, 2, far],
      ],
    );
  locks('Front lock R', 20, 8, ['ParamHairSide', 'ParamHairSideTip'], [1.8, 1.4]);
  locks('Front lock L', 20, 6.4, ['ParamHairSideL', 'ParamHairSideTipL'], [1.8, 1.4]);
  locks('Back hair R', 40, 13, ['ParamHairBack', 'ParamHairBackTip'], [2.1, 1.6]);
  locks('Back hair L', 40, 10.8, ['ParamHairBackL', 'ParamHairBackTipL'], [2.1, 1.6]);
  locks('Loose strands', 10, 4.6, ['ParamLoose', 'ParamLooseTip'], [2.2, 1.8]);
  // The light in the eyes trembles after every glance, nod and blink.
  tx.physics.addSetting({
    name: 'Light in the eyes',
    inputs: [
      ['ParamEyeBallX', 40],
      ['ParamAngleY', 25],
      ['ParamAngleX', 15],
      ['ParamEyeLOpen', 6],
    ].map(([n, weight]) => ({ parameter: P(n), weight, type: 'X' })),
    outputs: [
      { parameter: P('ParamSparkle'), weight: 100, type: 'Angle', particle: 1, scale: 3.4 },
    ],
    particles: [
      { x: 0, y: 0, mobility: 1, delay: 1, acceleration: 1, radius: 0 },
      { x: 0, y: 26, mobility: 0.95, delay: 0.8, acceleration: 1.1, radius: 26 },
    ],
    normalization: {
      position: { min: -10, default: 0, max: 10 },
      angle: { min: -10, default: 0, max: 10 },
    },
  });
  // Bouncing sets off a flutter that dies away.
  tx.physics.addSetting({
    name: 'Flutter',
    inputs: [
      { parameter: P('ParamBob'), weight: 55, type: 'X' },
      { parameter: P('ParamBreath'), weight: 25, type: 'X' },
      { parameter: P('ParamAngleY'), weight: 20, type: 'X' },
    ],
    outputs: [
      {
        parameter: P('ParamFlutter'),
        weight: 100,
        type: 'Angle',
        particle: 1,
        scale: 5,
        reflect: true,
      },
      {
        parameter: P('ParamFlutterTip'),
        weight: 100,
        type: 'Angle',
        particle: 2,
        scale: 4.6,
        reflect: true,
      },
    ],
    particles: [
      { x: 0, y: 0, mobility: 1, delay: 1, acceleration: 1, radius: 0 },
      { x: 0, y: 40, mobility: 0.94, delay: 0.75, acceleration: 0.9, radius: 40 },
      { x: 0, y: 76, mobility: 0.9, delay: 0.7, acceleration: 0.9, radius: 36 },
    ],
    normalization: {
      position: { min: -10, default: 0, max: 10 },
      angle: { min: -10, default: 0, max: 10 },
    },
  });
  tx.physics.addSetting({
    name: 'Blouse settling',
    inputs: [
      { parameter: P('ParamBob'), weight: 60, type: 'X' },
      { parameter: P('ParamBreath'), weight: 40, type: 'X' },
    ],
    outputs: [
      {
        parameter: P('ParamChest'),
        weight: 100,
        type: 'Angle',
        particle: 1,
        scale: 2.5,
        reflect: true,
      },
    ],
    particles: [
      { x: 0, y: 0, mobility: 1, delay: 1, acceleration: 1, radius: 0 },
      { x: 0, y: 30, mobility: 0.93, delay: 0.8, acceleration: 1, radius: 30 },
    ],
    normalization: {
      position: { min: -10, default: 0, max: 10 },
      angle: { min: -10, default: 0, max: 10 },
    },
  });
  // The skirt never hangs still: breath and bounce send a wave through its hems.
  tx.physics.addSetting({
    name: 'Hem wave',
    inputs: [
      ['ParamBob', 40, 'X'],
      ['ParamBodyAngleX', 25, 'X'],
      ['ParamBreath', 20, 'X'],
      ['ParamAngleX', 15, 'X'],
    ].map(([n, weight, type]) => ({ parameter: P(n), weight, type })),
    outputs: [
      { parameter: P('ParamHemWave'), weight: 100, type: 'Angle', particle: 1, scale: 6 },
      { parameter: P('ParamHemWaveLate'), weight: 100, type: 'Angle', particle: 3, scale: 6 },
    ],
    particles: [
      { x: 0, y: 0, mobility: 1, delay: 1, acceleration: 1, radius: 0 },
      { x: 0, y: 40, mobility: 0.92, delay: 0.7, acceleration: 0.9, radius: 40 },
      { x: 0, y: 80, mobility: 0.9, delay: 0.65, acceleration: 0.85, radius: 40 },
      { x: 0, y: 120, mobility: 0.9, delay: 0.6, acceleration: 0.8, radius: 40 },
    ],
    normalization: {
      position: { min: -10, default: 0, max: 10 },
      angle: { min: -10, default: 0, max: 10 },
    },
  });
  swing('Pearls and earrings', 0, [[5, 0.97, 1, 1.6]], [['ParamOrnament', 1, 2.6]]);
  swing(
    'Tie',
    120,
    [
      [7, 0.92, 0.85, 1.2],
      [6, 0.88, 0.8, 1.2],
    ],
    [
      ['ParamTie', 1, 3],
      ['ParamTieTip', 2, 2.4],
    ],
  );
  swing(
    'Skirt',
    120,
    [
      [10, 0.9, 0.75, 1],
      [9, 0.85, 0.7, 1],
    ],
    [
      ['ParamSkirt', 1, 4.6],
      ['ParamSkirtTip', 2, 3.6],
    ],
  );
  for (const [name, v] of Object.entries(EXPRESSIONS))
    tx.expression.create({
      name,
      fadeIn: 0.4,
      fadeOut: 0.4,
      entries: Object.entries(v).map(([n, value]) => ({ parameter: P(n), value, blend: 'Add' })),
    });
  motion(
    tx,
    'Idle',
    'Idle',
    7.2,
    true,
    bounce(7.2, 2.4, { knees: 0.5, breath: 0.9, shoulders: 0.35 }, [1.7, 5.2]),
  );
  motion(
    tx,
    'Scenes',
    'Act',
    18,
    true,
    act(18, IDLE, [1.15, 3.35, [6.2, 1.1], 8.7, 10.5, 14.25, 16.1]),
  );
  motion(tx, 'Humming', 'Act', 9.6, true, act(9.6, HUMMING, [[0.7, 6.1], 8.5]));
  motion(tx, 'Nod', 'Tap', 1.8, false, {
    ParamAngleY: [
      [0, 0],
      [0.35, 6],
      [0.75, -26],
      [1.15, 3],
      [1.8, 0],
    ],
    ParamBodyAngleY: [
      [0, 0],
      [0.8, -9],
      [1.8, 0],
    ],
    ParamEyeLOpen: [
      [0, 1],
      [0.6, 1],
      [0.75, 0],
      [0.9, 0],
      [1.1, 1],
      [1.8, 1],
    ],
    ParamEyeROpen: [
      [0, 1],
      [0.6, 1],
      [0.75, 0],
      [0.9, 0],
      [1.1, 1],
      [1.8, 1],
    ],
    ParamMouthForm: [
      [0, 0],
      [0.8, 0.8],
      [1.4, 0.8],
      [1.8, 0],
    ],
  });
  motion(tx, 'Tilt', 'Tap', 2.8, false, {
    ParamAngleZ: [
      [0, 0],
      [0.7, 27],
      [1.9, 27],
      [2.8, 0],
    ],
    ParamAngleX: [
      [0, 0],
      [0.7, 16],
      [1.9, 16],
      [2.8, 0],
    ],
    ParamBodyAngleZ: [
      [0, 0],
      [0.8, 9],
      [1.9, 9],
      [2.8, 0],
    ],
    ParamEyeLSmile: [
      [0, 0],
      [0.8, 1],
      [1.9, 1],
      [2.6, 0],
      [2.8, 0],
    ],
    ParamEyeRSmile: [
      [0, 0],
      [0.8, 1],
      [1.9, 1],
      [2.6, 0],
      [2.8, 0],
    ],
    ParamMouthForm: [
      [0, 0],
      [0.8, 1],
      [1.9, 1],
      [2.8, 0],
    ],
    ParamCheek: [
      [0, 0],
      [0.9, 0.7],
      [1.9, 0.7],
      [2.8, 0],
    ],
  });
  motion(tx, 'LookAway', 'Tap', 3.2, false, {
    ParamAngleX: [
      [0, 0],
      [0.8, -24],
      [2.2, -24],
      [3.2, 0],
    ],
    ParamAngleY: [
      [0, 0],
      [0.8, -8],
      [2.2, -8],
      [3.2, 0],
    ],
    ParamEyeBallX: [
      [0, 0],
      [0.5, -0.8],
      [1.6, -0.8],
      [2, 0.5],
      [2.6, 0.2],
      [3.2, 0],
    ],
    ParamBodyAngleX: [
      [0, 0],
      [0.9, -9],
      [2.2, -9],
      [3.2, 0],
    ],
    ParamCheek: [
      [0, 0],
      [1, 1],
      [2.4, 1],
      [3.2, 0],
    ],
  });
}
