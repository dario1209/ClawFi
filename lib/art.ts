/**
 * Where the game's pictures are. Everything here is cut from the homepage painting and stands in until the
 * commissioned art arrives in public/images/game/. To switch a picture over, change its path here. The rival
 * portraits are drawn for the game and are not stand-ins.
 */
const STAND_IN = "/images/placeholder";

export const ART = {
  bears: {
    0: `${STAND_IN}/bear-common.webp`,
    1: `${STAND_IN}/bear-rare.webp`,
    2: `${STAND_IN}/bear-legendary.webp`,
  },
  claw: {
    trolley: `${STAND_IN}/claw-trolley.webp`,
    hub: `${STAND_IN}/claw-hub.webp`,
    left: `${STAND_IN}/claw-left.webp`,
    middle: `${STAND_IN}/claw-middle.webp`,
    right: `${STAND_IN}/claw-right.webp`,
  },
  /** Folder of the two machines cut into layers, and of what drifts around them on the machines page. */
  showpiece: `${STAND_IN}/showpiece`,
  rivals: {
    computer: "/images/rivals/computer.svg",
    player: "/images/rivals/player.svg",
    agent: "/images/rivals/agent.svg",
  },
  cabinet: {
    dome: `${STAND_IN}/dome.webp`,
    column: `${STAND_IN}/column.webp`,
    base: `${STAND_IN}/base.webp`,
    joystick: `${STAND_IN}/joystick.webp`,
    button: `${STAND_IN}/button.webp`,
    crystal: `${STAND_IN}/crystal.webp`,
    backdrop: `${STAND_IN}/backdrop.webp`,
  },
} as const;
