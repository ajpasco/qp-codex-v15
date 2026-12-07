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
    const pendingMarker = loadVotingMarker(pollId);
    let votingResolved = false;
    let inFlight = false;

    async function check() {
      if (inFlight || lookup.signal.aborted) return;
      inFlight = true;
      const [marker, proof] = await Promise.all([
        votingResolved ? null : pendingMarker,
        loadCreatorProof(pollId),
      ]);
      if (lookup.signal.aborted) return;
      if (!votingResolved && marker === null) {
        setVoting({ kind: "blocked" });
        votingResolved = true;
      }
      if (marker === null && !proof) {
        inFlight = false;
        if (proof === null) window.clearInterval(tick);
        return;
      }
      const result = await loadPersonalPoll(pollId, marker, proof ?? null, lookup.signal);
      inFlight = false;
      if (result === null || lookup.signal.aborted) return;
      if (proof !== undefined) {
        window.clearInterval(tick);
        setCreatorProof(result.can_manage ? proof : null);
      }
      if (marker === null) return;
      votingResolved = true;
      if (result.option_id === null) {
        setVoting({ kind: "ready", marker });
      } else {
        setVoting({ kind: "confirmed", optionId: result.option_id });
        refresh();
      }
    }

    const tick = window.setInterval(check, POLL_REFRESH_MS);
    void check();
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
      if (!stopped && stored !== undefined && stored !== creatorProof) clearCreatorProof();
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
