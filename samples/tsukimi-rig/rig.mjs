// Rig helper: deformers described on the canvas. Every deformer keeps its rest rectangle, so a keyform is just a function
// (x, y in canvas pixels, parameter values) -> new x, y; the conversion to the parent's space happens here.
export const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
export const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
/**
 * Free canvas around the drawing, in pixels, for hair, skirt and bounces. The rig's own numbers
 * count from the drawing's corner.
 */
export const ROOM = { top: 190, side: 170 };

export class Rig {
  constructor(tx, meshes) {
    this.tx = tx;
    this.meshes = meshes;
    this.rest = {};
  }
  /** Canvas point to the space of a deformer's children (warps only; at rest a warp is its rectangle). */
  into(parent, [x, y]) {
    if (!parent) return [x + ROOM.side, y + ROOM.top];
    const r = this.rest[parent];
    return r.pivot ? [x - r.pivot[0], y - r.pivot[1]] : [(x - r.x) / r.w, (y - r.y) / r.h];
  }
  /** A warp over a canvas rectangle. keys: {Param: [values]}, move(x, y, {Param: value}) -> [x, y]. */
  warp(id, parent, rect, rows, cols, keys = {}, move, part) {
    const [x, y, w, h] = rect;
    this.rest[id] = { x, y, w, h };
    const a = this.into(parent, [x, y]),
      b = this.into(parent, [x + w, y + h]);
    this.tx.deformer.createWarp({
      exportId: id,
      name: id,
      part: part ? `@part:${part}` : null,
      parent: parent ? this.ref(parent) : null,
      rows,
      cols,
      rect: { x: a[0], y: a[1], width: b[0] - a[0], height: b[1] - a[1] },
    });
    this.rest[id].kind = 'warp';
    const at = [];
    for (let r = 0; r <= rows; r++)
      for (let c = 0; c <= cols; c++) at.push([x + (w * c) / cols, y + (h * r) / rows]);
    this.bind(this.ref(id), keys, (v) => ({
      grid: at.map((p) => this.into(parent, move(p[0], p[1], v))),
    }));
    return id;
  }
  /** A rotation about a canvas point. angle(values) in degrees, or the keyform's values. */
  turn(id, parent, pivot, keys = {}, angle, part) {
    this.rest[id] = { pivot, kind: 'rot' };
    const o = this.into(parent, pivot);
    this.tx.deformer.createRotation({
      exportId: id,
      name: id,
      part: part ? `@part:${part}` : null,
      parent: parent ? this.ref(parent) : null,
      origin: { x: o[0], y: o[1] },
    });
    this.bind(this.ref(id), keys, (v) => {
      const a = angle(v);
      return typeof a === 'number' ? { angle: a } : a;
    });
    return id;
  }
  ref(id) {
    return `@${this.rest[id].kind === 'rot' || this.rest[id].pivot ? 'rot' : 'warp'}:${id}`;
  }
  bind(target, keys, values) {
    const names = Object.keys(keys);
    for (const n of names)
      this.tx.rig.addBinding({ target, parameter: `@param:${n}`, keys: keys[n] });
    if (!names.length) return;
    const walk = (i, v) => {
      if (i === names.length) {
        this.tx.keyform.set({
          target,
          cell: Object.fromEntries(names.map((n) => [`@param:${n}`, v[n]])),
          values: values(v),
        });
        return;
      }
      for (const k of keys[names[i]]) walk(i + 1, { ...v, [names[i]]: k });
    };
    walk(0, {});
  }
  /** Puts a mesh into a deformer, in place, and optionally keys its points: move(x, y, values) on the canvas; opacity(values). */
  put(name, parent, keys = {}, move, opacity, order) {
    const m = this.meshes[name];
    if (!m) {
      (this.missing ??= []).push(name);
      return;
    }
    this.tx.mesh.setDeformer({
      target: m.ref,
      deformer: parent ? this.ref(parent) : null,
      converted: { keyforms: [{ positions: m.points.map((p) => this.into(parent, p)) }] },
    });
    this.bind(m.ref, keys, (v) => ({
      ...(move ? { positions: m.points.map((p) => this.into(parent, move(p[0], p[1], v))) } : {}),
      ...(opacity ? { opacity: opacity(v) } : {}),
      ...(order ? { drawOrder: order(v) } : {}),
    }));
  }
}
/**
 * The head as a solid: turns a canvas point like a point on an ellipsoid. `c` its middle, `tilt` the drawn head's own lean (radians),
 * `rx, ry, rz` its half sizes; `lift` how far before (+) or behind (-) the surface a part lies.
 */
export const headTurn =
  ({ c, tilt, rx, ry, rz }) =>
  (x, y, yaw, pitch, lift = 0, flat = 0) => {
    const cs = Math.cos(tilt),
      sn = Math.sin(tilt);
    const dx = x - c[0],
      dy = y - c[1];
    let u = dx * cs + dy * sn,
      v = -dx * sn + dy * cs;
    const q = Math.min(0.96, (u / rx) ** 2 + (v / ry) ** 2);
    const z = (1 - flat) * rz * Math.sqrt(1 - q) + lift;
    const a = (yaw * Math.PI) / 180,
      b = (pitch * Math.PI) / 180;
    const u1 = u * Math.cos(a) + z * Math.sin(a),
      z1 = z * Math.cos(a) - u * Math.sin(a),
      v1 = v * Math.cos(b) - z1 * Math.sin(b);
    return [c[0] + u1 * cs - v1 * sn, c[1] + u1 * sn + v1 * cs];
  };
