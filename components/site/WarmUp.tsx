"use client";

import { useEffect } from "react";
import { readChainConfig } from "@/lib/chain/config";
import { startGuest } from "@/lib/guest/session";

/**
 * Starts setting up the player's account before they reach a machine, so the machine is ready sooner. Renders
 * nothing: if setup fails here, the play page shows it and offers another try.
 */
export function WarmUp() {
  useEffect(() => {
    try {
      readChainConfig();
    } catch {
      return; // no arena configured in this build
    }
    startGuest();
  }, []);
  return null;
}
