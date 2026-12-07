import { useCallback, useEffect, useState } from "react";

import { loadCreatorProof, loadVotingMarker } from "../../../lib/poll-storage";
import { loadPersonalPoll, POLL_REFRESH_MS } from "../../../lib/polls";

export type VotingAccess =
  | { kind: "checking" }
  | { kind: "blocked" }
  | { kind: "ready"; marker: string }
  | { kind: "confirmed"; optionId: string };

export function usePollAccess(pollId: string, refresh: () => void, onProofLost: () => void) {
  const [voting, setVoting] = useState<VotingAccess>({ kind: "checking" });
  const [creatorProof, setCreatorProof] = useState<string | null>(null);
  const clearCreatorProof = useCallback(() => {
    setCreatorProof(null);
    onProofLost();
  }, [onProofLost]);

  useEffect(() => {
    const lookup = new AbortController();
    let tick: number | undefined;
    let inFlight = false;

    async function initialize() {
      const [marker, proof] = await Promise.all([loadVotingMarker(pollId), loadCreatorProof(pollId)]);
      if (lookup.signal.aborted) return;
      if (marker === null) setVoting({ kind: "blocked" });
      if (marker === null && proof === null) return;

      async function check() {
        if (inFlight || lookup.signal.aborted) return;
        inFlight = true;
        const result = await loadPersonalPoll(pollId, marker, proof, lookup.signal);
        inFlight = false;
        if (result === null || lookup.signal.aborted) return;

        window.clearInterval(tick);
        setCreatorProof(result.can_manage ? proof : null);
        if (marker === null) return;
        if (result.option_id === null) {
          setVoting({ kind: "ready", marker });
        } else {
          setVoting({ kind: "confirmed", optionId: result.option_id });
          refresh();
        }
      }

      tick = window.setInterval(() => { void check(); }, POLL_REFRESH_MS);
      void check();
    }

    void initialize();
    return () => {
      lookup.abort();
      window.clearInterval(tick);
    };
  }, [pollId, refresh]);

  useEffect(() => {
    if (creatorProof === null) return;
    let stopped = false;
    let inFlight = false;

    async function checkStoredProof() {
      if (inFlight || document.visibilityState !== "visible") return;
      inFlight = true;
      const stored = await loadCreatorProof(pollId);
      inFlight = false;
      if (!stopped && stored !== creatorProof) clearCreatorProof();
    }

    const tick = window.setInterval(checkStoredProof, POLL_REFRESH_MS);
    document.addEventListener("visibilitychange", checkStoredProof);
    return () => {
      stopped = true;
      window.clearInterval(tick);
      document.removeEventListener("visibilitychange", checkStoredProof);
    };
  }, [pollId, creatorProof, clearCreatorProof]);

  return { voting, creatorProof, clearCreatorProof };
}
