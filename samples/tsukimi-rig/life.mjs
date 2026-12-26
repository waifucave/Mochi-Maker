// What makes her live: standard groups, physics in several stages, expressions, motions. Only parameter names, nothing of the drawing.
const SWING = 4.5; // how freely everything swings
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
      ]
        .filter(([, w]) => w > 0)
        .map(([n, weight, type]) => ({ parameter: P(n), weight, type })),
      outputs: outputs.map(([n, particle, scale, weight = 100]) => ({
        parameter: P(n),
        weight,
        type: 'Angle',
        particle,
        scale: scale * SWING,
      })),
      particles: [
        { x: 0, y: 0, mobility: 1, delay: 1, acceleration: 1, radius: 0 },
        ...stages.map(([radius, mobility, delay, acceleration]) => ({
          x: 0,
          y: (y += radius),
          mobility,
          delay,
          acceleration,
          radius,
        })),
      ],
      normalization: {
        position: { min: -10, default: 0, max: 10 },
        angle: { min: -10, default: 0, max: 10 },
      },
    });
  };
  swing('Fringe', 0, [[4, 0.95, 0.9, 1.5]], [['ParamHairFront', 1, 1.5]]);
  swing(
    'Front locks',
    20,
    [
      [8, 0.95, 0.85, 1.2],
      [8, 0.9, 0.8, 1.2],
    ],
    [
      ['ParamHairSide', 1, 1.6],
      ['ParamHairSideTip', 2, 1.4],
    ],
  );
  swing(
    'Back hair',
    40,
    [
      [13, 0.92, 0.8, 1],
      [13, 0.88, 0.75, 1],
    ],
    [
      ['ParamHairBack', 1, 1.6],
      ['ParamHairBackTip', 2, 1.4],
    ],
  );
  swing('Pearls and earrings', 0, [[5, 0.97, 1, 1.6]], [['ParamOrnament', 1, 1.6]]);
  swing(
    'Tie',
    120,
    [
      [7, 0.92, 0.85, 1.2],
      [6, 0.88, 0.8, 1.2],
    ],
    [
      ['ParamTie', 1, 1.2],
      ['ParamTieTip', 2, 1.2],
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
      ['ParamSkirt', 1, 1.4],
      ['ParamSkirtTip', 2, 1.3],
    ],
  );
  for (const [name, v] of Object.entries(EXPRESSIONS))
    tx.expression.create({
      name,
      fadeIn: 0.4,
      fadeOut: 0.4,
      entries: Object.entries(v).map(([n, value]) => ({ parameter: P(n), value, blend: 'Add' })),
    });
  const T = 10;
  motion(tx, 'Idle', 'Idle', T, true, {
    ParamAngleX: wave(T, 1, 7),
    ParamAngleY: wave(T, 2, 3, 0.6),
    ParamAngleZ: wave(T, 1, 5, 0.9),
    ParamBodyAngleX: wave(T, 1, 2.5, -0.3),
    ParamBodyAngleZ: wave(T, 1, 2.2, 0.5),
    ParamBodyAngleY: wave(T, 2, 1.2),
    ParamBreath: wave(T, 3, 0.5, -Math.PI / 2, 0.5),
    ParamEyeBallX: wave(T, 1, 0.25, 0.4),
    ParamEyeLOpen: blinks(T, [2.6, 7.1]),
    ParamEyeROpen: blinks(T, [2.6, 7.1]),
  });
  motion(tx, 'Nod', 'Tap', 1.8, false, {
    ParamAngleY: [
      [0, 0],
      [0.35, 6],
      [0.75, -20],
      [1.15, 3],
      [1.8, 0],
    ],
    ParamBodyAngleY: [
      [0, 0],
      [0.8, -4],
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
      [0.7, 20],
      [1.9, 20],
      [2.8, 0],
    ],
    ParamAngleX: [
      [0, 0],
      [0.7, 10],
      [1.9, 10],
      [2.8, 0],
    ],
    ParamBodyAngleZ: [
      [0, 0],
      [0.8, 5],
      [1.9, 5],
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
      [0.9, -6],
      [2.2, -6],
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
