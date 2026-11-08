"use client";

import { useT } from "@/lib/i18n";
import type { Diagram } from "@/lib/tests/plans";

/** Small line drawings of where the phone goes for each test. Phone in green, sightline dashed. */
export function SetupDiagram({ kind }: { kind: Diagram }) {
  const t = useT();
  return (
    <svg className="setup-diagram" viewBox="0 0 240 120" role="img" aria-label={t("Phone placement")}>
      <defs>
        <marker id="dg-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
          <path d="M0 0L8 4L0 8z" fill="currentColor" />
        </marker>
      </defs>
      <g fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        {BODY[kind]}
      </g>
    </svg>
  );
}

function Phone({ x, y, landscape = false }: { x: number; y: number; landscape?: boolean }) {
  const w = landscape ? 26 : 14;
  const h = landscape ? 14 : 26;
  return (
    <g className="dg-phone">
      <rect x={x - w / 2} y={y - h / 2} width={w} height={h} rx="3" />
      <circle cx={landscape ? x + w / 2 - 5 : x} cy={landscape ? y : y - h / 2 + 5} r="1.6" />
    </g>
  );
}

/** A distance or placement note on the drawing, in the current language. */
function Label({ x, y, children }: { x: number; y: number; children: string }) {
  const t = useT();
  return (
    <text x={x} y={y}>
      {t(children)}
    </text>
  );
}

const ground = <path className="dg-ground" d="M8 104H232" />;

const BODY: Record<Diagram, React.ReactNode> = {
  situp: (
    <>
      {ground}
      <path d="M150 100l-44 0" />
      <circle cx="98" cy="98" r="6" />
      <path d="M150 100l18-24 16 24" />
      <path d="M104 92l14-8" />
      <Phone x={130} y={30} landscape />
      <path className="dg-sight" d="M130 40V88" />
      <text x="140" y="24">2–3 m</text>
    </>
  ),
  reach: (
    <>
      {ground}
      <path className="dg-tape" d="M70 100H200" />
      <path d="M88 100l0 0M88 100H150" />
      <circle cx="84" cy="74" r="6" />
      <path d="M88 80l20 14 34 2" />
      <path className="dg-tick" d="M150 96v8M120 98v6M180 98v6" />
      <Phone x={130} y={28} landscape />
      <path className="dg-sight" d="M130 38V90" />
      <Label x={146} y={24}>side, 2 m</Label>
    </>
  ),
  vjump: (
    <>
      {ground}
      <path className="dg-wall" d="M150 104V8" />
      <path className="dg-tick" d="M146 20h8M146 40h8M146 60h8M146 80h8" />
      <circle cx="132" cy="44" r="6" />
      <path d="M132 50v28M132 78l-6 24M132 78l6 24M132 56l8-34" />
      <Phone x={44} y={60} />
      <path className="dg-sight" d="M54 60H122" />
      <text x="62" y="54">3 m</text>
    </>
  ),
  bjump: (
    <>
      {ground}
      <path className="dg-line" d="M70 96v12" />
      <path className="dg-tape" d="M70 100H220" />
      <circle cx="60" cy="58" r="6" />
      <path d="M60 64v20M60 84l-5 18M60 84l5 18" />
      <path className="dg-arc" d="M66 56q50-46 104 34" markerEnd="url(#dg-arrow)" />
      <Phone x={130} y={20} landscape />
      <Label x={146} y={16}>side, 4 m</Label>
    </>
  ),
  throw: (
    <>
      {ground}
      <path className="dg-line" d="M60 96v12" />
      <circle cx="52" cy="58" r="6" />
      <path d="M52 64v20M52 84l-5 18M52 84l5 18" />
      <path className="dg-arc" d="M58 50q70-60 150 50" markerEnd="url(#dg-arrow)" />
      <path className="dg-tick" d="M130 98v8M200 98v8" />
      <Phone x={130} y={22} landscape />
      <Label x={146} y={18}>side, wide</Label>
    </>
  ),
  sprint: (
    <>
      {ground}
      <path className="dg-line" d="M30 92v16M210 92v16" />
      <text x="22" y="88">0</text>
      <text x="200" y="88">30 m</text>
      <circle cx="44" cy="70" r="5" />
      <path d="M44 75v14M44 89l-4 12M44 89l6 12" />
      <path className="dg-arc" d="M60 82H190" markerEnd="url(#dg-arrow)" />
      <Phone x={120} y={22} landscape />
      <path className="dg-sight" d="M108 30L36 92M132 30L204 92" />
    </>
  ),
  shuttle: (
    <>
      {ground}
      <path className="dg-line" d="M50 92v16M190 92v16" />
      <text x="44" y="88">A</text>
      <text x="186" y="88">B</text>
      <path className="dg-arc" d="M60 80H178" markerEnd="url(#dg-arrow)" />
      <path className="dg-arc" d="M180 90H62" markerEnd="url(#dg-arrow)" />
      <Phone x={120} y={22} landscape />
      <path className="dg-sight" d="M108 30L46 92M132 30L194 92" />
      <text x="104" y="74">10 m</text>
    </>
  ),
  height: (
    <>
      {ground}
      <path className="dg-wall" d="M150 104V8" />
      <path className="dg-tick" d="M146 30h8M146 70h8" />
      <text x="158" y="33">200</text>
      <text x="158" y="73">100</text>
      <circle cx="140" cy="28" r="6" />
      <path d="M140 34v34M140 68l-4 34M140 68l4 34M140 40l-6 22M140 40l6 22" />
      <Phone x={50} y={34} />
      <path className="dg-sight" d="M60 34H130" />
      <Label x={64} y={28}>level, 2.5 m</Label>
    </>
  ),
};
