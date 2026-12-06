const DEADLINE_MS = 10_000;
export const POLL_REFRESH_MS = 2_000;

export type Ballot = { question: string; options: string[] };
export type BallotErrors = Record<string, string>;
export type Publication = {
  payload: Ballot & { share_id: string };
  key: string;
  proof?: string;
};
export type PollSnapshot = {
  question: string;
  revision: number;
  options: { id: string; label: string; count: number }[];
};
type PublishResult =
  | { kind: "published"; path: string }
  | { kind: "invalid"; errors: BallotErrors }
  | { kind: "unavailable" }
  | { kind: "failed" };
export type LoadResult =
  | { kind: "loaded"; pollId: string; snapshot: PollSnapshot }
  | { kind: "unavailable" }
  | { kind: "failed" };

type PersonalChoice = { option_id: string | null };

export function privateToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function pollRequest<Result>(
  url: string,
  options: RequestInit,
  read: (response: Response) => Promise<Result>,
): Promise<Result> {
  const controller = new AbortController();
  const signal = options.signal
    ? AbortSignal.any([options.signal, controller.signal])
    : controller.signal;
  let timer: number | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => {
      reject(new Error("Poll request timed out"));
      controller.abort();
    }, DEADLINE_MS);
  });
  try {
    const response = fetch(url, { ...options, cache: "no-store", signal }).then(read);
    return await Promise.race([response, deadline]);
  } finally {
    window.clearTimeout(timer);
  }
}

export async function publishPoll(publication: Publication): Promise<PublishResult> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-Publish-Key": publication.key,
  };
  if (publication.proof) headers["X-Creator-Proof"] = publication.proof;
  try {
    return await pollRequest<PublishResult>("/api/polls", {
      method: "POST", headers, body: JSON.stringify(publication.payload),
    }, async (response) => {
      if (response.ok) return { kind: "published", path: (await response.json()).share_url };
      if (response.status === 410) return { kind: "unavailable" };
      if (response.status === 422) {
        const body = await response.json();
        if (body.errors) return { kind: "invalid", errors: body.errors };
      }
      return { kind: "failed" };
    });
  } catch {
    return { kind: "failed" };
  }
}

export async function loadPoll(id: string, signal: AbortSignal): Promise<LoadResult> {
  try {
    return await pollRequest<LoadResult>(
      "/api/polls/" + encodeURIComponent(id), { signal }, async (response) => {
        if (response.ok) {
          // Key browser storage by the API's canonical ID, including on alternate URL spellings.
          const pollId = response.headers.get("Content-Location")?.split("/").pop() || id;
          return { kind: "loaded", pollId, snapshot: await response.json() };
        }
        return { kind: response.status === 404 ? "unavailable" : "failed" };
      },
    );
  } catch {
    return { kind: "failed" };
  }
}

export async function loadPersonalChoice(
  id: string, marker: string, signal: AbortSignal,
): Promise<PersonalChoice | null> {
  try {
    return await pollRequest(
      "/api/polls/" + encodeURIComponent(id) + "/me",
      { headers: { "X-Vote-Marker": marker }, signal },
      async (response) => {
        if (!response.ok) return null;
        const { option_id } = await response.json();
        return typeof option_id === "string" || option_id === null ? { option_id } : null;
      },
    );
  } catch {
    return null;
  }
}

export async function submitVote(
  id: string, marker: string, optionId: string, signal: AbortSignal,
): Promise<string | null> {
  try {
    return await pollRequest(
      "/api/polls/" + encodeURIComponent(id) + "/votes",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Vote-Marker": marker },
        body: JSON.stringify({ option_id: optionId }),
        signal,
      },
      async (response) => {
        if (!response.ok) return null;
        const { option_id } = await response.json();
        return typeof option_id === "string" ? option_id : null;
      },
    );
  } catch {
    return null;
  }
}

const lineBreaks = /[\n\r\v\f\u001c\u001d\u001e\u0085\u2028\u2029]/u;
// Match the backend's trimming after line-break validation.
const outerWhitespace = /^\p{White_Space}+|\p{White_Space}+$/gu;

function textError(value: string, maximum: number): string | undefined {
  if (lineBreaks.test(value)) return "single_line";
  const trimmed = value.replace(outerWhitespace, "");
  if (!trimmed) return "required";
  if (Array.from(trimmed).length > maximum) return "too_long";
  if (trimmed.includes("\u0000") || /[\uD800-\uDFFF]/u.test(trimmed)) return "invalid_text";
}

export function validateBallot({ question, options }: Ballot): BallotErrors {
  const errors: BallotErrors = {};
  const questionError = textError(question, 200);
  if (questionError) errors.question = questionError;
  if (options.length < 2 || options.length > 5) errors.options = "option_count";
  const seen = new Set<string>();
  options.forEach((option, index) => {
    const error = textError(option, 80);
    const normalized = option.replace(outerWhitespace, "").toLowerCase();
    if (error) errors[`options.${index}`] = error;
    else if (seen.has(normalized)) errors[`options.${index}`] = "duplicate";
    seen.add(normalized);
  });
  return errors;
}

export function fieldMessage(field: "question" | "option", code?: string): string | undefined {
  switch (code) {
    case "required": return `Enter ${field === "question" ? "a" : "an"} ${field}.`;
    case "single_line": return `Enter the ${field} on one line.`;
    case "too_long": return `Use ${field === "question" ? 200 : 80} characters or fewer.`;
    case "duplicate": return "Enter a different option.";
    case "invalid_text": return `Enter the ${field} as plain text.`;
  }
}

const countFormatter = new Intl.NumberFormat("en-US");

export function formatCount(count: number): string {
  return countFormatter.format(count);
}

export function formatTotal(count: number): string {
  return `${formatCount(count)} ${count === 1 ? "vote" : "votes"}`;
}
