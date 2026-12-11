import type { Tier } from "@/lib/game/rules";

const BODY: Record<Tier, string> = { 0: "#E8C7A5", 1: "#F2A65A", 2: "#EF6B5B" };
const INK = "#3B5578";
const BLUSH = "#F6C9C1";
const RIBBON = "#C8372D";

/** A teddy bear standing on y = 0, centered on x = 0, about 80 units tall. The tier sets its color and ribbon. */
export function Bear({ tier }: { tier: Tier }) {
  const body = BODY[tier];
  return (
    <g>
      <ellipse cx={-12} cy={-3} rx={10} ry={6.5} fill={body} stroke={INK} strokeOpacity={0.35} />
      <ellipse cx={12} cy={-3} rx={10} ry={6.5} fill={body} stroke={INK} strokeOpacity={0.35} />
      <ellipse cx={-24} cy={-30} rx={7} ry={12} transform="rotate(22 -24 -30)" fill={body} stroke={INK} strokeOpacity={0.35} />
      <ellipse cx={24} cy={-30} rx={7} ry={12} transform="rotate(-22 24 -30)" fill={body} stroke={INK} strokeOpacity={0.35} />
      <ellipse cx={0} cy={-26} rx={22} ry={24} fill={body} stroke={INK} strokeOpacity={0.35} />
      <ellipse cx={0} cy={-22} rx={11} ry={13} fill="#FBF5F0" fillOpacity={0.55} />
      <circle cx={-15} cy={-75} r={8.5} fill={body} stroke={INK} strokeOpacity={0.35} />
      <circle cx={15} cy={-75} r={8.5} fill={body} stroke={INK} strokeOpacity={0.35} />
      <circle cx={-15} cy={-75} r={4.2} fill={BLUSH} />
      <circle cx={15} cy={-75} r={4.2} fill={BLUSH} />
      <circle cx={0} cy={-58} r={19.5} fill={body} stroke={INK} strokeOpacity={0.35} />
      <ellipse cx={0} cy={-53} rx={8.5} ry={6.5} fill={BLUSH} />
      <circle cx={0} cy={-56} r={2.6} fill={INK} />
      <circle cx={-7.5} cy={-63} r={2.3} fill={INK} />
      <circle cx={7.5} cy={-63} r={2.3} fill={INK} />
      {tier > 0 && <Bow color={tier === 2 ? RIBBON : INK} />}
    </g>
  );
}

function Bow({ color }: { color: string }) {
  return (
    <g transform="translate(0 -40)">
      <path d="M0 0 L-13 -7 L-13 7 Z" fill={color} />
      <path d="M0 0 L13 -7 L13 7 Z" fill={color} />
      <circle r={3.6} fill={color} stroke="#FBF5F0" strokeOpacity={0.6} />
    </g>
  );
}
