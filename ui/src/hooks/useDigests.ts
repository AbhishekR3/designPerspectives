/**
 * The digests of the code (COD-13) for the Import page: where they stand, and a build of them. The server works out where they stand by reading
 * code, for up to two seconds, so it is asked when the page opens, after a build, when the model or what dp may open changed, and when a person asks,
 * never on a timer.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { sameStand } from "../common/digestsText";
import { errorMessage } from "../common/notify";
import type { DigestBuildRequest, DigestBuildResult, DigestsResponse } from "../types";

export interface DigestsApi {
  /** The last answer: it stays while dp looks again. Null until the first one, and for who may not see the digests. */
  data: DigestsResponse | null;
  /** Why the last look failed. */
  error: string | null;
  looking: boolean;
  /** What a build that runs was asked for (the `what` of `build`). It runs until the list says what it did. */
  building: string | null;
  /** What the last build did, or why there was none; both null while one runs. The first goes when the digests stand otherwise than right after it. */
  built: DigestBuildResult | null;
  refused: string | null;
  /** Look again. While a look runs no second one starts. Null: no answer. */
  look(): Promise<DigestsResponse | null>;
  /** Something of the digests is another one now (a summary): look again, also when a look runs, which began before. */
  changed(): void;
  /** `what`: the button that asked. While a build runs nothing happens. */
  build(what: string, body: DigestBuildRequest): Promise<void>;
}

/** `version`: another one when where the digests stand can have changed. `on`: this person may see digests; without it nothing is asked. */
export function useDigests(version: string, on: boolean): DigestsApi {
  const [data, setData] = useState<DigestsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [looking, setLooking] = useState(false);
  const [building, setBuilding] = useState<string | null>(null);
  const [built, setBuilt] = useState<DigestBuildResult | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const underWay = useRef<AbortController | null>(null);
  const busy = useRef(false);
  const alive = useRef(false);
  /** The first answer since the last build; "due" until it is there. */
  const after = useRef<DigestsResponse | "due" | null>(null);

  /** The one that runs is of an older state of the code or the model: the server stops it. */
  const lookNow = useCallback(async (): Promise<DigestsResponse | null> => {
    underWay.current?.abort();
    const mine = new AbortController();
    underWay.current = mine;
    setLooking(true);
    let got: DigestsResponse | null = null;
    try {
      const answer = await api.digests(mine.signal);
      if (!mine.signal.aborted) {
        got = answer;
        setData(answer);
        if (after.current === "due") after.current = answer;
        else if (after.current && !sameStand(after.current, answer)) {
          after.current = null;
          setBuilt(null);
        }
        setError(null);
      }
    } catch (e) {
      if (!mine.signal.aborted) setError(errorMessage(e));
    }
    if (underWay.current === mine) {
      underWay.current = null;
      setLooking(false);
    }
    return got;
  }, []);

  useEffect(() => {
    if (!on) return;
    alive.current = true;
    void lookNow();
    return () => {
      alive.current = false;
      underWay.current?.abort();
    };
  }, [lookNow, on, version]);

  const look = useCallback(async () => {
    if (underWay.current || !alive.current) return null;
    setRefused(null); // it was about a build that is over
    return lookNow();
  }, [lookNow]);
  const changed = useCallback(() => void (alive.current && lookNow()), [lookNow]);
  const build = useCallback(
    async (what: string, body: DigestBuildRequest) => {
      if (busy.current) return;
      busy.current = true;
      setBuilding(what);
      setBuilt(null);
      setRefused(null);
      after.current = null;
      try {
        setBuilt(await api.digestsBuild(body));
        after.current = "due";
      } catch (e) {
        setRefused(errorMessage(e));
      }
      // A build goes on when the person leaves the page; then nobody waits for the list.
      if (alive.current) await lookNow();
      busy.current = false;
      setBuilding(null);
    },
    [lookNow],
  );
  return { data: on ? data : null, error: on ? error : null, looking, building, built, refused, look, changed, build };
}
