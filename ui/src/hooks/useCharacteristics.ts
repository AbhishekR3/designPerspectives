// The characteristics table (MOD-14), for its page. One instance, in App: the server computes it at each request and stores
// nothing (see `useVersionAnswer`).

import { api } from "../api";
import type { AppState, CharacteristicsResponse } from "../types";
import { useVersionAnswer, type VersionAnswer } from "./useVersionAnswer";

export type CharacteristicsApi = VersionAnswer<CharacteristicsResponse>;

/** `watching`: the page is open. `opening`: a version or a diagram is being opened (`loading` of useModel). */
export function useCharacteristics(state: AppState | null, watching: boolean, opening: boolean): CharacteristicsApi {
  return useVersionAnswer(state, "/characteristics", api.characteristics, watching, opening);
}
