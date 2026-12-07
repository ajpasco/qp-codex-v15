import { type FormEvent, useEffect, useRef, useState } from "react";

import { type PollSnapshot, submitVote } from "../../../lib/polls";
import { Icon, Notice } from "../../_components/poll-shell";
import type { VotingAccess } from "./use-poll-access";
import styles from "./voting-ballot.module.css";

export function VotingBallot({
  pollId, options, access, refresh, editing,
}: {
  pollId: string;
  options: PollSnapshot["options"];
  access: VotingAccess;
  refresh: (snapshot?: PollSnapshot) => void;
  editing: boolean;
}) {
  const [confirmed, setConfirmed] = useState<string | null>(null);
  const [selection, setSelection] = useState("");
  const [submission, setSubmission] = useState<"idle" | "missing" | "pending" | "failed" | "changed">("idle");
  const vote = useRef<AbortController | null>(null);

  const selectionAvailable = options.some(({ id }) => id === selection);
  const choiceChanged = submission === "changed" || (selection !== "" && !selectionAvailable);

  useEffect(() => () => vote.current?.abort(), []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (access.kind !== "ready" || vote.current) return;
    if (!selectionAvailable) {
      setSubmission(choiceChanged ? "changed" : "missing");
      event.currentTarget.querySelector("input")?.focus();
      return;
    }

    const request = new AbortController();
    vote.current = request;
    setSubmission("pending");
    const result = await submitVote(pollId, access.marker, selection, request.signal);
    if (request.signal.aborted) return;
    vote.current = null;
    switch (result.kind) {
      case "confirmed":
        setSubmission("idle");
        setConfirmed(result.optionId);
        refresh();
        break;
      case "changed":
        setSelection("");
        setSubmission("changed");
        refresh(result.snapshot);
        break;
      case "failed":
        setSubmission("failed");
        break;
    }
  }

  if (editing) return null;

  const confirmedOption = confirmed ?? (access.kind === "confirmed" ? access.optionId : null);
  if (confirmedOption !== null) {
    const recorded = options.find(({ id }) => id === confirmedOption);
    return (
      <div className={styles.receipt}>
        <Notice tone="good">
          Your vote is counted.{recorded && ` You chose ${recorded.label}.`}
        </Notice>
        <div>
          <h2 className="options-heading">Ballot</h2>
          <ul className="choices" role="list">
            {options.map(({ id, label }) => (
              <li key={id} className={id === confirmedOption ? `choice ${styles.chosen}` : "choice"}>
                {id === confirmedOption && <Icon name="check" />}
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
        {choiceChanged && !pending && <Notice tone="bad">That option changed. Choose again.</Notice>}
        {submission === "failed" && !choiceChanged && <Notice tone="bad">We couldn&apos;t confirm your vote. Try again.</Notice>}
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
                  if (submission === "missing" || choiceChanged) setSubmission("idle");
                }}
              />
              <span className={styles.radio} aria-hidden="true" />
              <span>{label}</span>
            </label>
          ))}
        </div>
        {submission === "missing" && !choiceChanged && <Notice tone="bad">Choose an option to vote.</Notice>}
      </fieldset>
      <div className="actions" aria-live="polite">
        <button tabIndex={0} className="button primary" type="submit" disabled={disabled}>
          {pending ? "Submitting vote…" : submission === "failed" && !choiceChanged ? "Try again" : "Submit vote"}
        </button>
        <p className="hint">{access.kind === "checking" ? "Checking voting access…" : "One vote per browser"}</p>
      </div>
    </form>
  );
}
