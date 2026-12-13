"use client";

import type { MachineTheme } from "@/components/machine/Machine";
import { practiceSource } from "@/lib/game/practice";
import { GameScreen } from "./GameScreen";

/** The game screen on a practice match. The source holds functions, so it is chosen here, on the client side. */
export function PracticeGame({ machine }: { machine: MachineTheme }) {
  return <GameScreen source={practiceSource} theme={machine} />;
}
