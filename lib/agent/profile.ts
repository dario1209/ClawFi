import type { KeyValueStore } from "../guest/storage";
import { PERSONALITIES, type Personality } from "./policy";

export type Profile = { name: string; personality: Personality };

const KEY = "clawfi.agent.v1";
export const DEFAULT_PROFILE: Profile = { name: "", personality: "tactical" };

export function loadProfile(store: KeyValueStore): Profile {
  try {
    const saved = JSON.parse(store.get(KEY) ?? "{}") as Partial<Profile>;
    return {
      name: typeof saved.name === "string" ? saved.name.slice(0, 24) : "",
      personality: PERSONALITIES.find((p) => p === saved.personality) ?? DEFAULT_PROFILE.personality,
    };
  } catch {
    return DEFAULT_PROFILE;
  }
}

export function saveProfile(store: KeyValueStore, profile: Profile): void {
  store.set(KEY, JSON.stringify(profile));
}
