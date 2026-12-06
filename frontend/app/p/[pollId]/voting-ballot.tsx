import { type FormEvent, useEffect, useRef, useState } from "react";

import { loadVotingMarker } from "../../../lib/poll-storage";
import { loadPersonalChoice, type PollSnapshot, submitVote } from "../../../lib/polls";
import { Icon, Notice } from "../../_components/poll-shell";
import styles from "./voting-ballot.module.css";

const LOOKUP_TICK_MS = 2_000;

type VotingAccess =
  | { kind: "checking" }
  | { kind: "blocked" }
  | { kind: "ready"; marker: string }
  | { kind: "confirmed"; optionId: string };

export function VotingBallot({
  pollId, options, onConfirmed,
}: {
  pollId: string;
  options: PollSnapshot["options"];
  onConfirmed: () => void;
}) {
  const [access, setAccess] = useState<VotingAccess>({ kind: "checking" });
  const [selection, setSelection] = useState("");
  const [submission, setSubmission] = useState<"idle" | "missing" | "pending" | "failed">("idle");
  const vote = useRef<AbortController | null>(null);

  useEffect(() => {
    const lookup = new AbortController();
    let tick: number | undefined;
    let inFlight = false;

    async function initialize() {
      const marker = await loadVotingMarker(pollId);
      if (lookup.signal.aborted) return;
      if (marker === null) {
        setAccess({ kind: "blocked" });
        return;
      }

      async function check(retainedMarker: string) {
        if (inFlight || lookup.signal.aborted) return;
        inFlight = true;
        const result = await loadPersonalChoice(pollId, retainedMarker, lookup.signal);
        inFlight = false;
        if (result === null || lookup.signal.aborted) return;
        window.clearInterval(tick);
        if (result.option_id === null) {
          setAccess({ kind: "ready", marker: retainedMarker });
        } else {
          setAccess({ kind: "confirmed", optionId: result.option_id });
          onConfirmed();
        }
      }

      tick = window.setInterval(() => { void check(marker); }, LOOKUP_TICK_MS);
      void check(marker);
    }

    void initialize();
    return () => {
      lookup.abort();
      window.clearInterval(tick);
      vote.current?.abort();
    };
  }, [pollId, onConfirmed]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (access.kind !== "ready" || vote.current) return;
    if (!options.some(({ id }) => id === selection)) {
      setSubmission("missing");
      event.currentTarget.querySelector("input")?.focus();
      return;
    }

    const request = new AbortController();
    vote.current = request;
    setSubmission("pending");
    const optionId = await submitVote(pollId, access.marker, selection, request.signal);
    if (request.signal.aborted) return;
    vote.current = null;
    if (optionId === null) {
      setSubmission("failed");
    } else {
      setSubmission("idle");
      setAccess({ kind: "confirmed", optionId });
      onConfirmed();
    }
  }

  if (access.kind === "confirmed") {
    const recorded = options.find(({ id }) => id === access.optionId);
    return (
      <div className={styles.receipt}>
        <Notice tone="good">
          Your vote is counted.{recorded && ` You chose ${recorded.label}.`}
        </Notice>
        <div>
          <h2 className="options-heading">Ballot</h2>
          <ul className="choices" role="list">
            {options.map(({ id, label }) => (
              <li key={id} className={id === access.optionId ? `choice ${styles.chosen}` : "choice"}>
                {id === access.optionId && <Icon name="check" />}
                <span>{label}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    );
  }

  const pending = submission === "pending";
  const disabled = access.kind !== "ready" || pending;
  return (
    <form noValidate onSubmit={handleSubmit}>
      <fieldset disabled={disabled} className={styles.fieldset}>
        <legend>Choose one option.</legend>
        {access.kind === "blocked" && <Notice tone="warn">Allow this browser to save site data to vote.</Notice>}
        {submission === "failed" && <Notice tone="bad">We couldn&apos;t confirm your vote. Try again.</Notice>}
        <div className="choices">
          {options.map(({ id, label }) => (
            <label key={id} className={`choice ${styles.option}`}>
              <input
                type="radio"
                name="choice"
                value={id}
                required
                tabIndex={0}
                checked={selection === id}
                onChange={() => {
                  setSelection(id);
                  if (submission === "missing") setSubmission("idle");
                }}
              />
              <span className={styles.radio} aria-hidden="true" />
              <span>{label}</span>
            </label>
          ))}
        </div>
        {submission === "missing" && <Notice tone="bad">Choose an option to vote.</Notice>}
      </fieldset>
      <div className="actions" aria-live="polite">
        <button tabIndex={0} className="button primary" type="submit" disabled={disabled}>
          {pending ? "Submitting vote…" : submission === "failed" ? "Try again" : "Submit vote"}
        </button>
        <p className="hint">{access.kind === "checking" ? "Checking voting access…" : "One vote per browser"}</p>
      </div>
    </form>
  );
}
