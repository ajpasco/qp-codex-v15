"use client";

import { useCallback, useEffect, useState } from "react";

import {
  formatCount, formatTotal, loadPoll, type LoadResult, POLL_REFRESH_MS, type PollSnapshot,
} from "../../../lib/polls";
import { Notice, PollShell } from "../../_components/poll-shell";
import { VotingBallot } from "./voting-ballot";

function Tally({ options }: Pick<PollSnapshot, "options">) {
  const total = options.reduce((sum, option) => sum + option.count, 0);
  return (
    <aside className="readout" aria-labelledby="tally-heading">
      <div className="tally-heading">
        <h2 id="tally-heading">Current tally</h2>
        <span className="metric total">{formatTotal(total)}</span>
      </div>
      <ul className="tally-list" role="list">
        {options.map(({ id, label, count }) => (
          <li key={id} className="tally-row">
            <div className="tally-label"><span>{label}</span><span className="metric">{formatCount(count)}</span></div>
            <span className="track" aria-hidden="true">
              <span className="fill" style={{ width: total ? `${count / total * 100}%` : "0%" }} />
            </span>
          </li>
        ))}
      </ul>
    </aside>
  );
}

export function PublicPoll({ pollId }: { pollId: string }) {
  const [load, setLoad] = useState({ afterVote: false });
  const [result, setResult] = useState<LoadResult | null>(null);

  useEffect(() => {
    const request = new AbortController();
    let retryTimer: number | undefined;

    async function readSnapshot() {
      const response = await loadPoll(pollId, request.signal);
      if (request.signal.aborted) return;
      if (response.kind === "failed" && load.afterVote) {
        retryTimer = window.setTimeout(() => { void readSnapshot(); }, POLL_REFRESH_MS);
        return;
      }
      setResult((previous) => {
        if (previous?.kind === "loaded" && response.kind === "loaded" &&
            response.snapshot.revision < previous.snapshot.revision) {
          return previous;
        }
        return response;
      });
    }

    void readSnapshot();
    return () => {
      request.abort();
      window.clearTimeout(retryTimer);
    };
  }, [pollId, load]);

  const refreshAfterVote = useCallback(() => setLoad({ afterVote: true }), []);

  function retry() {
    setResult(null);
    setLoad({ afterVote: false });
  }

  if (result?.kind === "loaded") {
    const { question, options } = result.snapshot;
    return (
      <PollShell wide>
        <div className="panel-body split">
          <div>
            <h1 className="question">{question}</h1>
            <VotingBallot pollId={result.pollId} options={options} onConfirmed={refreshAfterVote} />
          </div>
          <Tally options={options} />
        </div>
      </PollShell>
    );
  }

  return (
    <PollShell>
      <div className="panel-body">
        {!result && <h1 role="status">Loading poll…</h1>}
        {result?.kind === "unavailable" && <h1>This poll is unavailable.</h1>}
        {result?.kind === "failed" && (
          <>
            <h1 className="heading">Poll unavailable</h1>
            <Notice tone="bad">Couldn&apos;t load the poll. Try again.</Notice>
            <div className="actions"><button tabIndex={0} type="button" className="button primary" onClick={retry}>Retry</button></div>
          </>
        )}
      </div>
    </PollShell>
  );
}
