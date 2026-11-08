"use client";

import { useId, type ReactNode } from "react";
import { useT, type Translate } from "@/lib/i18n";
import type { Diagram } from "@/lib/tests/plans";

/**
 * Setup drawings for the camera tests, in two panels:
 *  - where the phone goes: from above for the floor tests, from the side for the wall tests;
 *  - what the phone's screen should show, in the test's orientation.
 * People are pictograms built from joint angles, so every pose keeps the same proportions.
 * Colours are CSS variables (app/globals.css): the camera card is always dark, the session
 * page's brief follows the sunlight theme.
 */
export function SetupDiagram({ kind }: { kind: Diagram }) {
  const t = useT();
  const uid = `dg${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const scene = SCENES[kind](t, uid);
  const box = scene.portrait ? PORTRAIT : LANDSCAPE;
  const panel = scene.portrait ? PANEL_WIDE : PANEL;
  return (
    <svg className="setup-diagram" viewBox="0 0 320 132" role="img" aria-label={t("Phone placement")}>
      <defs>
        <clipPath id={`${uid}-panel`}>
          <rect x={panel.x} y={panel.y} width={panel.w} height={panel.h} rx="10" />
        </clipPath>
        <clipPath id={`${uid}-screen`}>
          <rect x={box.inner.x} y={box.inner.y} width={box.inner.w} height={box.inner.h} rx="5" />
        </clipPath>
        <pattern id={`${uid}-hatch`} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <path className="dg-hatch" d="M0 0V5" />
        </pattern>
      </defs>
      <g className="dg-plan" clipPath={`url(#${uid}-panel)`}>
        <rect className="dg-floor" x={panel.x} y={panel.y} width={panel.w} height={panel.h} />
        {scene.plan}
      </g>
      <g className="dg-view">
        <rect className="dg-bezel" x={box.outer.x} y={box.outer.y} width={box.outer.w} height={box.outer.h} rx="12" />
        <g clipPath={`url(#${uid}-screen)`}>
          <rect className="dg-screen" x={box.inner.x} y={box.inner.y} width={box.inner.w} height={box.inner.h} />
          {scene.screen}
        </g>
        <circle className="dg-cam" cx={box.cam[0]} cy={box.cam[1]} r="1.5" />
      </g>
      <text className="dg-cap" x={panel.x + 4} y="128">
        {scene.view === "above" ? t("From above") : t("From the side")}
      </text>
      <text className="dg-cap" x={box.outer.x + box.outer.w} y="128" textAnchor="end">
        {t("On the screen")}
      </text>
    </svg>
  );
}

interface Scene {
  view: "above" | "side";
  portrait: boolean;
  plan: ReactNode;
  screen: ReactNode;
}

const PANEL = { x: 2, y: 2, w: 176, h: 114 };
const PANEL_WIDE = { x: 2, y: 2, w: 240, h: 114 };
const LANDSCAPE = { outer: { x: 186, y: 20, w: 132, h: 78 }, inner: { x: 192, y: 25, w: 120, h: 68 }, cam: [189, 59] };
const PORTRAIT = { outer: { x: 252, y: 2, w: 66, h: 114 }, inner: { x: 257, y: 8, w: 56, h: 102 }, cam: [285, 5] };

/* ---------- geometry ---------- */

type P = readonly [number, number];

const r1 = (n: number) => Math.round(n * 10) / 10;
const rad = (deg: number) => (deg * Math.PI) / 180;
const go = (p: P, len: number, deg: number): P => [p[0] + len * Math.cos(rad(deg)), p[1] + len * Math.sin(rad(deg))];
const angle = (a: P, b: P) => (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
const path = (...ps: P[]) => `M${ps.map((p) => `${r1(p[0])} ${r1(p[1])}`).join("L")}`;
/** Filled arrowhead with its tip at `tip`, pointing along `deg`. */
const tri = (tip: P, deg: number, size: number) => `${path(go(tip, size, deg + 154), tip, go(tip, size, deg - 154))}Z`;
const metres = (t: Translate, n: string) => `${n} ${t("m")}`;

/* ---------- people ---------- */

/** Proportions as fractions of standing height. */
const B = { torso: 0.3, gap: 0.03, head: 0.07, thigh: 0.245, shin: 0.235, foot: 0.07, upper: 0.19, fore: 0.22, shoulder: 0.88 };

/** Directions in degrees (0 = right, 90 = down): thigh, shin, foot, upper arm, forearm. */
type Limbs = readonly [number, number, number, number, number];

interface Side {
  hip: P;
  size: number;
  torso: number;
  head?: number;
  near: Limbs;
  far?: Limbs;
}

function joints(f: Side) {
  const s = f.size;
  const neck = go(f.hip, B.torso * s, f.torso);
  const shoulder = go(f.hip, B.torso * B.shoulder * s, f.torso);
  const head = go(neck, (B.gap + B.head) * s, f.head ?? f.torso);
  const limb = (a: Limbs) => {
    const knee = go(f.hip, B.thigh * s, a[0]);
    const ankle = go(knee, B.shin * s, a[1]);
    const toe = go(ankle, B.foot * s, a[2]);
    const elbow = go(shoulder, B.upper * s, a[3]);
    const hand = go(elbow, B.fore * s, a[4]);
    return { knee, ankle, toe, elbow, hand };
  };
  return { neck, shoulder, head, near: limb(f.near), far: f.far ? limb(f.far) : null };
}

/** Side-view pictogram. Near limbs are cut out from what is behind them; far limbs are dimmer. */
function Person({ f, other = false, ghost = false }: { f: Side; other?: boolean; ghost?: boolean }) {
  const s = f.size;
  const j = joints(f);
  const lw = 0.078 * s;
  const cut = lw + 0.07 * s;
  const leg = (l: NonNullable<typeof j.far>) => path(f.hip, l.knee, l.ankle, l.toe);
  const arm = (l: NonNullable<typeof j.far>) => path(j.shoulder, l.elbow, l.hand);
  // The cut-out starts part way down the thigh and upper arm, so hips and shoulders stay joined.
  const legCut = path(go(f.hip, B.thigh * s * 0.45, f.near[0]), j.near.knee, j.near.ankle, j.near.toe);
  const armCut = path(go(j.shoulder, B.upper * s * 0.4, f.near[3]), j.near.elbow, j.near.hand);
  return (
    <g className={`dg-person${other ? " is-other" : ""}${ghost ? " is-ghost" : ""}`}>
      {j.far ? (
        <g className="dg-limb-far" strokeWidth={r1(lw)}>
          <path d={leg(j.far)} />
          <path d={arm(j.far)} />
        </g>
      ) : null}
      <path className="dg-limb" d={path(f.hip, j.neck)} strokeWidth={r1(0.135 * s)} />
      {ghost ? null : <path className="dg-knock" d={legCut} strokeWidth={r1(cut)} />}
      <path className="dg-limb" d={leg(j.near)} strokeWidth={r1(lw)} />
      {ghost ? null : <path className="dg-knock" d={armCut} strokeWidth={r1(cut)} />}
      <path className="dg-limb" d={arm(j.near)} strokeWidth={r1(lw)} />
      {ghost ? null : <circle className="dg-knock-fill" cx={r1(j.head[0])} cy={r1(j.head[1])} r={r1((B.head + 0.035) * s)} />}
      <circle className="dg-skin" cx={r1(j.head[0])} cy={r1(j.head[1])} r={r1(B.head * s)} />
    </g>
  );
}

/** Front-view pictogram standing on `base` (the point between the feet). */
function FrontPerson({ base, size: s, reach }: { base: P; size: number; reach?: 1 | -1 }) {
  const x = base[0];
  const hipY = base[1] - (B.thigh + B.shin + 0.045) * s;
  const neckY = hipY - B.torso * s;
  const head: P = [x, neckY - (B.gap + B.head) * s];
  const lw = 0.078 * s;
  const shoulder = (side: number): P => [x + side * 0.128 * s, neckY + 0.05 * s];
  const arm = (side: number) => {
    const a = shoulder(side);
    if (side === reach) {
      const e: P = [a[0] + side * 0.01 * s, a[1] - B.upper * s];
      return path(a, e, [e[0], e[1] - B.fore * s]);
    }
    const e: P = [a[0] + side * 0.022 * s, a[1] + B.upper * s];
    return path(a, e, [e[0] + side * 0.008 * s, e[1] + B.fore * s]);
  };
  const leg = (side: number) => {
    const k: P = [x + side * 0.06 * s, hipY + B.thigh * s];
    const an: P = [x + side * 0.068 * s, k[1] + B.shin * s];
    return path([x + side * 0.05 * s, hipY], k, an, [an[0] + side * 0.045 * s, an[1] + 0.008 * s]);
  };
  return (
    <g className="dg-person">
      <path className="dg-limb" d={leg(-1)} strokeWidth={r1(lw)} />
      <path className="dg-limb" d={leg(1)} strokeWidth={r1(lw)} />
      <path className="dg-limb" d={path([x, hipY], [x, neckY + 0.035 * s])} strokeWidth={r1(0.2 * s)} />
      {[-1, 1].map((side) => (
        <g key={side}>
          <path className="dg-knock" d={arm(side)} strokeWidth={r1(lw + 0.06 * s)} />
          <path className="dg-limb" d={arm(side)} strokeWidth={r1(lw)} />
        </g>
      ))}
      <circle className="dg-knock-fill" cx={r1(head[0])} cy={r1(head[1])} r={r1((B.head + 0.035) * s)} />
      <circle className="dg-skin" cx={r1(head[0])} cy={r1(head[1])} r={r1(B.head * s)} />
    </g>
  );
}

/** A person seen from above: shoulders and head, with optional hands. */
function TopPerson({ at, facing, other = false, hands }: { at: P; facing: number; other?: boolean; hands?: [P, P] }) {
  const a = go(at, 8, facing - 90);
  const b = go(at, 8, facing + 90);
  const h = go(at, 1.2, facing);
  return (
    <g className={`dg-person${other ? " is-other" : ""}`}>
      {hands ? <path className="dg-limb" d={path(a, hands[0]) + path(b, hands[1])} strokeWidth="4" /> : null}
      <path className="dg-limb" d={path(a, b)} strokeWidth="7" />
      <circle className="dg-knock-fill" cx={r1(h[0])} cy={r1(h[1])} r="5.8" />
      <circle className="dg-skin" cx={r1(h[0])} cy={r1(h[1])} r="4.5" />
    </g>
  );
}

/* ---------- things ---------- */

/** The phone seen from above, lens towards `look`. */
function TopPhone({ at, look }: { at: P; look: number }) {
  const lens = go(at, 1.4, look);
  return (
    <g className="dg-phone">
      <path d={path(go(at, 8, look - 90), go(at, 8, look + 90))} strokeWidth="6.5" />
      <circle cx={r1(lens[0])} cy={r1(lens[1])} r="1.3" />
    </g>
  );
}

/** The phone seen from the side, upright on a stand, lens to the right. */
function SidePhone({ at, ground }: { at: P; ground: number }) {
  const hub: P = [at[0], at[1] + 9 + (ground - at[1] - 9) * 0.5];
  return (
    <g>
      <path className="dg-stand" d={path([at[0], at[1] + 9], hub) + path([at[0] - 11, ground], hub, [at[0] + 11, ground]) + path(hub, [at[0], ground])} />
      <g className="dg-phone">
        <rect x={at[0] - 2.6} y={at[1] - 9} width="5.2" height="18" rx="1.6" />
        <circle cx={at[0] + 1.2} cy={at[1] - 5.5} r="1.1" />
      </g>
    </g>
  );
}

/** Field of view: a pale wedge from the lens with dashed edges. */
function Fov({ from, a, b }: { from: P; a: P; b: P }) {
  return (
    <g>
      <path className="dg-fov-fill" d={`${path(from, a, b)}Z`} />
      <path className="dg-fov-edge" d={path(a, from, b)} />
    </g>
  );
}

function Move({ from, to }: { from: P; to: P }) {
  const deg = angle(from, to);
  return (
    <g>
      <path className="dg-move-line" d={path(from, go(to, -3.5, deg))} />
      <path className="dg-move-head" d={tri(to, deg, 5)} />
    </g>
  );
}

function Curve({ from, via, to }: { from: P; via: P; to: P }) {
  const deg = angle(via, to);
  const end = go(to, -3.5, deg);
  return (
    <g>
      <path className="dg-move-line" d={`M${r1(from[0])} ${r1(from[1])}Q${r1(via[0])} ${r1(via[1])} ${r1(end[0])} ${r1(end[1])}`} />
      <path className="dg-move-head" d={tri(to, deg, 5)} />
    </g>
  );
}

/** Distance with arrowheads at both ends and the label on the line. */
function Dim({ a, b, label }: { a: P; b: P; label: string }) {
  const deg = angle(a, b);
  const m: P = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  return (
    <g>
      <path className="dg-dim-line" d={path(go(a, 3, deg), go(b, -3, deg))} />
      <path className="dg-dim-head" d={tri(a, deg + 180, 4) + tri(b, deg, 4)} />
      <text className="dg-label" x={r1(m[0])} y={r1(m[1] + 3.3)} textAnchor="middle">
        {label}
      </text>
    </g>
  );
}

/** Measuring tape: a band with tick marks every `every` units. */
function Tape({ a, b, every, width = 3.2 }: { a: P; b: P; every: number; width?: number }) {
  const deg = angle(a, b);
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  let ticks = "";
  for (let s = every; s < len - 1; s += every) {
    const p = go(a, s, deg);
    ticks += path(go(p, width / 2, deg + 90), go(p, width / 2, deg - 90));
  }
  return (
    <g>
      <path className="dg-tape-band" d={path(a, b)} strokeWidth={width} />
      <path className="dg-tape-tick" d={ticks} />
    </g>
  );
}

/** A line on the floor (take-off, throw, start or finish). */
const Line = ({ a, b, width = 3 }: { a: P; b: P; width?: number }) => <path className="dg-line" d={path(a, b)} strokeWidth={width} />;

const Cone = ({ at, size = 2.4 }: { at: P; size?: number }) => <circle className="dg-cone" cx={at[0]} cy={at[1]} r={size} />;

/** A cone standing on the floor, seen from the side. */
const SideCone = ({ at }: { at: P }) => <path className="dg-cone" d={`${path([at[0] - 2.4, at[1]], [at[0], at[1] - 6], [at[0] + 2.4, at[1]])}Z`} />;

/** A wall seen edge-on from the side: its face at x, hatched behind. */
function SideWall({ x, top, bottom, hatch }: { x: number; top: number; bottom: number; hatch: string }) {
  return (
    <g>
      <rect className="dg-wall" x={x} y={top} width="11" height={bottom - top} />
      <rect x={x} y={top} width="11" height={bottom - top} fill={`url(#${hatch})`} />
      <path className="dg-wall-face" d={path([x, top], [x, bottom])} />
    </g>
  );
}

/** A tape mark on a wall with its reading, `gap` units to the right of the mark. */
function WallMark({ x, y, label, gap = 9 }: { x: number; y: number; label: string; gap?: number }) {
  return (
    <g>
      <path className="dg-mark" d={path([x, y], [x + 7, y])} />
      <text className="dg-num" x={x + gap} y={y + 2.5}>
        {label}
      </text>
    </g>
  );
}

/* ---------- scenes ---------- */

const SCENES: Record<Diagram, (t: Translate, uid: string) => Scene> = {
  height: (t, uid) => ({
    view: "side",
    portrait: true,
    plan: (
      <>
        <Fov from={[67, 45]} a={[205, -6]} b={[205, 120]} />
        <path className="dg-ground-line" d={path([8, 104], [236, 104])} />
        <SideWall x={205} top={6} bottom={104} hatch={`${uid}-hatch`} />
        <WallMark x={198} y={59} label="100" gap={22} />
        <WallMark x={198} y={14} label="200" gap={22} />
        <Person f={{ hip: [199, 70.5], size: 66, torso: -90, head: -90, near: [90, 90, 180, 94, 90], far: [92, 88, 180, 96, 92] }} />
        <path className="dg-sight" d={path([70, 45], [189, 45])} />
        <SidePhone at={[66, 45]} ground={104} />
        <Dim a={[66, 111]} b={[205, 111]} label={metres(t, "2–3")} />
      </>
    ),
    screen: (
      <>
        <rect className="dg-ground" x="257" y="100" width="56" height="10" />
        <WallMark x={286} y={61} label="100" />
        <WallMark x={286} y={22} label="200" />
        <FrontPerson base={[271, 100]} size={58} />
        <path className="dg-read" d={path([261, 42.3], [292, 42.3])} />
      </>
    ),
  }),

  vjump: (t, uid) => ({
    view: "side",
    portrait: true,
    plan: (
      <>
        <Fov from={[67, 58]} a={[205, -6]} b={[205, 120]} />
        <path className="dg-ground-line" d={path([8, 104], [236, 104])} />
        <SideWall x={205} top={6} bottom={104} hatch={`${uid}-hatch`} />
        <WallMark x={198} y={47.6} label="150" gap={22} />
        <WallMark x={198} y={10} label="250" gap={22} />
        <FrontPerson base={[184, 104]} size={56} reach={1} />
        <Move from={[192, 33]} to={[192, 18]} />
        <path className="dg-sight" d={path([70, 58], [172, 58])} />
        <SidePhone at={[66, 58]} ground={104} />
        <Dim a={[66, 111]} b={[205, 111]} label={metres(t, "3")} />
      </>
    ),
    screen: (
      <>
        <rect className="dg-ground" x="257" y="100" width="56" height="10" />
        <WallMark x={287} y={47} label="150" />
        <WallMark x={287} y={11.5} label="250" />
        <ellipse className="dg-shadow" cx="270" cy="100.5" rx="8" ry="1.6" />
        <path className="dg-read" d={path([275, 40.3], [286, 40.3])} />
        <Person
          f={{ hip: [270, 63.5], size: 50, torso: -90, head: -96, near: [92, 96, 62, 100, 94], far: [86, 100, 70, -84, -88] }}
        />
        <Move from={[281, 40]} to={[281, 30]} />
      </>
    ),
  }),

  situp: (t) => ({
    view: "above",
    portrait: false,
    plan: (
      <>
        <Fov from={[90, 104]} a={[18, 12]} b={[162, 12]} />
        <rect className="dg-mat" x="30" y="24" width="112" height="31" rx="4" />
        <TopPerson at={[132, 15]} facing={110} other hands={[[121, 36], [117, 33]]} />
        <g className="dg-person">
          <path className="dg-limb" d={path([57, 31], [48, 26], [44, 37]) + path([57, 49], [48, 54], [44, 43])} strokeWidth="4.5" />
          <path className="dg-limb" d={path([82, 36], [102, 33], [116, 35], [122, 35]) + path([82, 44], [102, 47], [116, 45], [122, 45])} strokeWidth="5.5" />
          <path className="dg-limb" d={path([60, 40], [82, 40])} strokeWidth="14" />
          <path className="dg-limb" d={path([57, 31], [57, 49])} strokeWidth="7" />
          <circle className="dg-knock-fill" cx="46" cy="40" r="6.6" />
          <circle className="dg-skin" cx="46" cy="40" r="5.3" />
        </g>
        <TopPhone at={[90, 106]} look={-90} />
        <Dim a={[90, 99]} b={[90, 59]} label={metres(t, "2–3")} />
      </>
    ),
    screen: (
      <>
        <rect className="dg-ground" x="192" y="81" width="120" height="12" />
        <rect className="dg-mat" x="198" y="78" width="104" height="4" rx="1.5" />
        <Person other f={{ hip: [292, 64.5], size: 54, torso: -122, head: -140, near: [90, 0, 90, 122, 112], far: [88, 2, 90, 118, 108] }} />
        <Person ghost f={{ hip: [252, 74], size: 60, torso: 180, near: [-48, 58, 0, -140, 115] }} />
        <Person f={{ hip: [252, 74], size: 60, torso: -88, head: -84, near: [-48, 58, 0, -10, -146], far: [-50, 56, 0, -14, -150] }} />
        <Curve from={[226, 63]} via={[224, 42]} to={[241, 38]} />
      </>
    ),
  }),

  reach: (t) => ({
    view: "above",
    portrait: false,
    plan: (
      <>
        <Fov from={[90, 104]} a={[22, 10]} b={[158, 10]} />
        <Tape a={[60, 40]} b={[152, 40]} every={8} />
        <Line a={[116, 22]} b={[116, 58]} width={2.4} />
        <text className="dg-num" x="116" y="19" textAnchor="middle">
          23
        </text>
        <g className="dg-person">
          <path className="dg-limb" d={path([66, 37], [114, 25]) + path([66, 43], [114, 55])} strokeWidth="6" />
          <path className="dg-limb" d={path([71, 31], [71, 49])} strokeWidth="6.5" />
          <circle className="dg-knock-fill" cx="80" cy="40" r="6.3" />
          <circle className="dg-skin" cx="80" cy="40" r="5" />
          <path className="dg-limb" d={path([71, 31], [112, 38.4]) + path([71, 49], [112, 41.6])} strokeWidth="4.2" />
        </g>
        <TopPhone at={[90, 106]} look={-90} />
        <Dim a={[90, 99]} b={[90, 61]} label={metres(t, "2")} />
      </>
    ),
    screen: (
      <>
        <rect className="dg-ground" x="192" y="81" width="120" height="12" />
        <Tape a={[200, 86]} b={[312, 86]} every={7} width={2.6} />
        <Line a={[243, 91]} b={[245, 82]} width={2.2} />
        <Person f={{ hip: [213, 76.5], size: 62, torso: -45, head: -32, near: [0, 0, -80, 15, 10], far: [-1, 0, -80, 19, 12] }} />
        <path className="dg-read" d={path([250, 72.5], [250, 86])} />
      </>
    ),
  }),

  bjump: (t) => ({
    view: "above",
    portrait: false,
    plan: (
      <>
        <Fov from={[84, 104]} a={[18, 8]} b={[156, 8]} />
        <Tape a={[40, 26]} b={[172, 26]} every={13} />
        <Line a={[40, 10]} b={[40, 42]} />
        <TopPerson at={[30, 26]} facing={0} />
        <Move from={[48, 13]} to={[110, 13]} />
        <ellipse className="dg-print" cx="116" cy="21" rx="3.4" ry="2.2" />
        <ellipse className="dg-print" cx="116" cy="31" rx="3.4" ry="2.2" />
        <TopPhone at={[84, 106]} look={-90} />
        <Dim a={[84, 99]} b={[84, 44]} label={metres(t, "3–4")} />
      </>
    ),
    screen: (
      <>
        <rect className="dg-ground" x="192" y="80" width="120" height="13" />
        <Tape a={[213, 86]} b={[312, 86]} every={10} width={2.6} />
        <Line a={[211, 92]} b={[214, 80.5]} width={2.6} />
        <Person ghost f={{ hip: [202, 67], size: 40, torso: -48, head: -40, near: [32, 116, 0, 128, 150] }} />
        <Person f={{ hip: [254, 67], size: 40, torso: -56, head: -45, near: [18, 102, 0, 14, 0], far: [24, 106, 0, 22, 6] }} />
        <Curve from={[209, 52]} via={[234, 16]} to={[256, 46]} />
        <path className="dg-measure" d={path([213, 89], [213, 91.5], [261, 91.5], [261, 89])} />
      </>
    ),
  }),

  throw: () => ({
    view: "above",
    portrait: false,
    plan: (
      <>
        <Fov from={[98, 104]} a={[8, 6]} b={[176, 6]} />
        <Tape a={[34, 26]} b={[176, 26]} every={12} />
        <Line a={[34, 10]} b={[34, 42]} />
        <TopPerson at={[25, 26]} facing={180} />
        <Move from={[40, 13]} to={[122, 13]} />
        <circle className="dg-ball" cx="128" cy="26" r="3.6" />
        <TopPhone at={[98, 106]} look={-90} />
      </>
    ),
    screen: (
      <>
        <rect className="dg-ground" x="192" y="80" width="120" height="13" />
        <Tape a={[212, 86]} b={[312, 86]} every={9} width={2.6} />
        <Line a={[210, 92]} b={[213, 80.5]} width={2.6} />
        <Person f={{ hip: [208, 61.5], size: 40, torso: -75, head: -58, near: [102, 92, 150, -76, -64], far: [80, 96, 150, -82, -70] }} />
        <circle className="dg-ball" cx="219" cy="32" r="3.6" />
        <Curve from={[224, 30]} via={[262, 8]} to={[290, 74]} />
        <circle className="dg-ball" cx="292" cy="77.5" r="3.8" />
      </>
    ),
  }),

  sprint: (t) => ({
    view: "above",
    portrait: false,
    plan: (
      <>
        <rect className="dg-lane" x="2" y="13" width="176" height="20" />
        <Fov from={[94, 106]} a={[8, 10]} b={[176, 10]} />
        <Line a={[28, 11]} b={[28, 35]} />
        <Line a={[160, 11]} b={[160, 35]} />
        <Cone at={[28, 7]} />
        <Cone at={[28, 39]} />
        <Cone at={[160, 7]} />
        <Cone at={[160, 39]} />
        <TopPerson at={[17, 23]} facing={0} />
        <Move from={[36, 23]} to={[150, 23]} />
        <Dim a={[28, 50]} b={[160, 50]} label={metres(t, "30")} />
        <TopPhone at={[94, 108]} look={-90} />
        <Dim a={[94, 101]} b={[94, 58]} label={metres(t, "≈ 20")} />
      </>
    ),
    screen: (
      <>
        <rect className="dg-ground" x="192" y="60" width="120" height="33" />
        <Line a={[203, 89]} b={[209, 63]} width={2.2} />
        <Line a={[301, 89]} b={[295, 63]} width={2.2} />
        <SideCone at={[209, 63]} />
        <SideCone at={[203, 90]} />
        <SideCone at={[295, 63]} />
        <SideCone at={[301, 90]} />
        <Person f={{ hip: [224, 64], size: 28, torso: -76, head: -78, near: [38, 112, 8, 128, 78], far: [116, 160, 100, 58, -32] }} />
        <Move from={[238, 52]} to={[286, 52]} />
      </>
    ),
  }),

  shuttle: (t) => ({
    view: "above",
    portrait: false,
    plan: (
      <>
        <rect className="dg-lane" x="2" y="13" width="176" height="20" />
        <Fov from={[90, 106]} a={[14, 10]} b={[166, 10]} />
        <Line a={[38, 11]} b={[38, 35]} />
        <Line a={[142, 11]} b={[142, 35]} />
        <TopPerson at={[29, 23]} facing={0} />
        <Move from={[46, 18]} to={[136, 18]} />
        <Move from={[136, 28]} to={[46, 28]} />
        <Dim a={[38, 47]} b={[142, 47]} label={metres(t, "10")} />
        <TopPhone at={[90, 108]} look={-90} />
        <Dim a={[90, 101]} b={[90, 55]} label={metres(t, "≈ 9")} />
      </>
    ),
    screen: (
      <>
        <rect className="dg-ground" x="192" y="60" width="120" height="33" />
        <Line a={[207, 89]} b={[212, 63]} width={2.2} />
        <Line a={[297, 89]} b={[292, 63]} width={2.2} />
        <Person f={{ hip: [282, 68], size: 30, torso: -12, head: -2, near: [52, 118, 0, 70, 78], far: [118, 150, 90, 110, 120] }} />
        <Move from={[222, 46]} to={[276, 46]} />
        <Move from={[276, 54]} to={[222, 54]} />
      </>
    ),
  }),
};
