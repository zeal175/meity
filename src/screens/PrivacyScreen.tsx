import { useState } from "react";
import { useApp } from "../app/context";
import { activeConsent, consentAllowsAssessment } from "../domain/protocol";
import { blankData, downloadData } from "../storage/store";
import { DeviceIcon } from "../ui/icons";
import { Button, Screen } from "../ui/ui";

export function PrivacyScreen() {
  const { data, pop, commit, replaceData, reset } = useApp();
  const [confirming, setConfirming] = useState(false);

  function revoke(consentId: string) {
    commit((draft) => {
      const consent = draft.consents.find((row) => row.id === consentId);
      if (consent) consent.revokedAt = new Date().toISOString();
    });
  }

  return (
    <Screen
      title="Privacy"
      lede="Scores stay in this browser. This version does not record video and does not send results to a server."
      onBack={pop}
    >
      <div className="logo-row">
        <DeviceIcon width={28} height={28} />
        <span>On this device</span>
      </div>
      <ul className="steps">
        <li>
          <b>1</b>
          <span>A test can start only after capture, storage, and analysis are agreed. Under 18, the guardian is named.</span>
        </li>
        <li>
          <b>2</b>
          <span>Revoking consent blocks the next test. Results already saved stay until you delete them.</span>
        </li>
        <li>
          <b>3</b>
          <span>There is no camera model in this version, so a score is never labelled as AI.</span>
        </li>
      </ul>

      <div className="section">
        <h2>Consent you can revoke</h2>
        {data.athletes.length === 0 ? <p className="empty">No athletes yet.</p> : null}
        {data.athletes.map((athlete) => {
          const consent = activeConsent(data.consents, athlete.id);
          const open = consentAllowsAssessment(consent);
          return (
            <div key={athlete.id} className="trial">
              <span>
                <strong>{athlete.name}</strong>
                <span className="meta">{open ? `Agreed by ${consent?.grantedBy}` : "No active consent"}</span>
              </span>
              {open && consent ? (
                <Button tone="quiet" onClick={() => revoke(consent.id)}>
                  Revoke
                </Button>
              ) : null}
            </div>
          );
        })}
      </div>

      <div className="stack">
        <Button tone="secondary" onClick={() => downloadData(data)}>
          Download data
        </Button>
        <Button
          tone="secondary"
          onClick={() => {
            commit((draft) => {
              draft.role = null;
            });
            reset({ name: "role" });
          }}
        >
          Switch who is holding the phone
        </Button>
        {confirming ? (
          <div className="confirm">
            <p>Delete every athlete, consent, and result on this device?</p>
            <div className="actions">
              <Button tone="secondary" onClick={() => setConfirming(false)}>
                Keep
              </Button>
              <Button
                onClick={() => {
                  replaceData(blankData());
                  reset({ name: "role" });
                }}
              >
                Delete all
              </Button>
            </div>
          </div>
        ) : (
          <Button tone="quiet" onClick={() => setConfirming(true)}>
            Delete everything on this device
          </Button>
        )}
      </div>
    </Screen>
  );
}
