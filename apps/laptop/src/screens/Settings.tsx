import {
  LIVE_SITE_ORIGIN,
  MOCK_DIRECTOR,
  MOCK_SITE_ORIGIN,
  SCORING_TEST_EVENT_ID,
} from "@mwhe/core";
import { useState } from "react";

import { messageOf } from "../message";
import { isTauri } from "../platform";
import { UPDATE_PAUSED } from "../updates/messages";
import { useAppUpdates } from "../updates/updates-context";
import type { UpdatePhase } from "../updates/use-app-updates";
import { useAppVersion } from "../use-app-version";
import { useHub } from "../use-hub";
import { Banner, Field } from "../ui";
import { SignInLink } from "./SignInLink";
import { UpdateProgress } from "./UpdatePrompt";
import { useGoogleSignIn } from "./use-google-sign-in";

const dev = import.meta.env.DEV;

function UpdateStatus() {
  const updates = useAppUpdates();
  const phase: UpdatePhase = updates.phase;
  const busy = phase.kind === "checking" || phase.kind === "downloading";
  return (
    <div className="stack">
      <div className="row">
        <button
          type="button"
          className="btn small"
          disabled={busy || updates.paused}
          onClick={updates.checkNow}
        >
          {phase.kind === "checking" ? "Checking…" : "Check for updates"}
        </button>
        {phase.kind === "available" && updates.offer ? (
          <button type="button" className="btn primary small" onClick={updates.install}>
            Update now
          </button>
        ) : null}
      </div>
      {phase.kind === "upToDate" ? (
        <p className="hint">This copy is up to date.</p>
      ) : null}
      {phase.kind === "available" && updates.offer ? (
        <p className="hint">Version {updates.offer.version} is available.</p>
      ) : null}
      {phase.kind === "downloading" ? (
        <>
          <p className="hint">Downloading the update…</p>
          <UpdateProgress percent={phase.percent} />
        </>
      ) : null}
      {phase.kind === "error" ? <Banner tone="error">{phase.message}</Banner> : null}
      {phase.kind === "paused" ? <p className="hint">{UPDATE_PAUSED}</p> : null}
    </div>
  );
}

export function Settings() {
  const hub = useHub();
  const version = useAppVersion();
  const google = useGoogleSignIn();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  return (
    <div className="stack">
      <h1>Settings</h1>
      {error ? <Banner tone="error">{error}</Banner> : null}
      {google.error ? <Banner tone="error">{google.error}</Banner> : null}
      <section className="card" style={{ padding: 16 }}>
        <h2>Account</h2>
        {hub.account && hub.hasToken ? (
          <>
            <p>
              {hub.account.name} · {hub.account.email} · {hub.account.role}
            </p>
            <p className="hint">
              Sign-in is stored in{" "}
              {isTauri() ? "Windows Credential Manager" : "this browser tab"}. The token
              is not written into the race file.
            </p>
            <button type="button" className="btn" onClick={() => void hub.signOut()}>
              Sign out
            </button>
          </>
        ) : (
          <div className="stack">
            <p className="hint">Race directors and admins only. Riders are refused.</p>
            <button
              type="button"
              className="btn google"
              disabled={google.busy}
              onClick={() => void google.start()}
            >
              Sign in with Google
            </button>
            {google.busy ? (
              <div className="stack">
                <p className="hint">
                  Finish in the browser. The app continues by itself.{" "}
                  <button
                    type="button"
                    className="linkish"
                    onClick={() => google.setShowCode(true)}
                  >
                    Trouble signing in? Enter a code instead
                  </button>
                </p>
                {google.pageUrl ? (
                  <SignInLink url={google.pageUrl} onError={google.reportError} />
                ) : null}
              </div>
            ) : null}
            {google.showCode ? (
              <div className="inline">
                <input
                  aria-label="One-time code"
                  value={google.typed}
                  onChange={(event) => google.setTyped(event.target.value)}
                  placeholder="ABCD-EFGH"
                />
                <button type="button" className="btn small" onClick={google.submitCode}>
                  Use code
                </button>
                <button type="button" className="btn small" onClick={google.cancel}>
                  Cancel
                </button>
              </div>
            ) : null}
            <Field label="Email">
              <input value={email} onChange={(event) => setEmail(event.target.value)} />
            </Field>
            <Field label="Password">
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
            </Field>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void hub
                  .signIn({ email, password })
                  .catch((caught: unknown) => setError(messageOf(caught)))
                  .finally(() => setBusy(false));
              }}
            >
              Sign in with email
            </button>
          </div>
        )}
      </section>
      <section className="card" style={{ padding: 16 }}>
        <h2>Site</h2>
        <p>
          {dev ? hub.baseUrl : LIVE_SITE_ORIGIN} is built in. There is no app id to type.
        </p>
        <p className="hint">
          Contact fields (birth date, phone, email, emergency contact, safety
          acknowledgement) are encrypted on this laptop with AES-256-GCM. The key lives in{" "}
          {isTauri()
            ? "Windows Credential Manager, separate from the sign-in token"
            : "this browser’s storage, because the preview has no Credential Manager"}
          . They are left out of results, the phone roster, exports, and the changelog.
        </p>
        {hub.pendingUploads > 0 ? (
          <p>
            {hub.pendingUploads} new series rider{hub.pendingUploads === 1 ? "" : "s"}{" "}
            waiting to upload.{" "}
            <button
              type="button"
              className="linkish"
              onClick={() => void hub.flushUploads()}
            >
              Try now
            </button>
          </p>
        ) : (
          <p className="hint">No series riders are waiting to upload.</p>
        )}
      </section>
      {dev ? (
        <section className="card" style={{ padding: 16 }}>
          <h2>Developer</h2>
          <p className="dev-note">
            This block is not in the packaged app. It points the preview at the mock site.
          </p>
          <div className="row">
            <button
              type="button"
              className="btn small"
              onClick={() => {
                void hub.setDevSite(MOCK_SITE_ORIGIN);
                setEmail(MOCK_DIRECTOR.email);
                setPassword(MOCK_DIRECTOR.password);
              }}
            >
              Use mock site
            </button>
            <button
              type="button"
              className="btn small"
              onClick={() => void hub.setDevSite(LIVE_SITE_ORIGIN)}
            >
              Use live site
            </button>
            <button
              type="button"
              className="btn small"
              disabled={!hub.hasToken}
              onClick={() =>
                void hub
                  .touchEvent(hub.activeEventId ?? SCORING_TEST_EVENT_ID)
                  .catch((caught: unknown) => setError(messageOf(caught)))
              }
            >
              Simulate a site change
            </button>
          </div>
        </section>
      ) : null}
      <section className="card" style={{ padding: 16 }}>
        <h2>About</h2>
        <p>
          MWHE Race Scorer
          {version ? ` · version ${version}` : ""}
        </p>
        <p className="hint">
          Races stay on this laptop
          {isTauri() ? " in your Windows profile" : ""}. Signing out does not delete them.
          Uninstalling the program keeps them unless you check "Delete the application
          data".
        </p>
        <UpdateStatus />
      </section>
    </div>
  );
}
