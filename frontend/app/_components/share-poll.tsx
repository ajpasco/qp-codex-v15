"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { Icon, Notice } from "./poll-shell";

export function SharePoll({ path, hasProof }: { path: string; hasProof: boolean }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  const url = new URL(path, window.location.origin).href;
  useEffect(() => { heading.current?.focus(); }, []);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(url);
      setCopy("copied");
    } catch {
      setCopy("failed");
    }
  }

  return (
    <div className="panel-body">
      <div className="panel-icon"><Icon name="link" /></div>
      <h1 className="heading" tabIndex={-1} ref={heading}>Your poll is ready</h1>
      <p className="description">Anyone with the link can view the tally and vote.</p>
      {hasProof && <p className="description">Use the browser that created this poll to edit or delete it.</p>}
      {!hasProof && <Notice tone="warn">This poll was published without edit or delete access.</Notice>}
      <div className="field share-field">
        <label htmlFor="poll-link">Poll link</label>
        <textarea className="share-url" id="poll-link" rows={2} value={url} readOnly />
      </div>
      {copy === "copied" && <Notice tone="good">Link copied</Notice>}
      {copy === "failed" && <Notice tone="bad">Couldn&apos;t copy the link. Select it to copy it manually.</Notice>}
      <div className="actions">
        <button tabIndex={0} type="button" className="button primary" onClick={copyLink}><Icon name="copy" />Copy link</button>
        <Link tabIndex={0} className="button" href={path} prefetch={false}><Icon name="arrow" />Open poll</Link>
      </div>
    </div>
  );
}
