import { useApp } from "../app/context";
import { ageBand, bandLabel, bestTrial, formatValue, getTest } from "../domain/protocol";
import { ageInYears } from "../domain/protocol";
import { sampleAthletes, sampleConsents } from "../domain/sample";
import { ChevronIcon, ShieldIcon } from "../ui/icons";
import { Button, Screen } from "../ui/ui";

export function HomeScreen() {
  const { data, commit, push } = useApp();
  const recent = [...data.assessments].sort((a, b) => b.capturedAt.localeCompare(a.capturedAt)).slice(0, 5);
  const self = data.athletes.find((athlete) => athlete.id === data.selfAthleteId) ?? null;

  function addSample() {
    commit((draft) => {
      for (const athlete of sampleAthletes()) {
        if (!draft.athletes.some((row) => row.id === athlete.id)) draft.athletes.push(athlete);
      }
      for (const consent of sampleConsents()) {
        if (!draft.consents.some((row) => row.id === consent.id)) draft.consents.push(consent);
      }
    });
  }

  const title = data.role === "athlete" ? (self ? self.name : "Choose your profile") : `Hello, ${data.personName.split(" ")[0] || "coach"}`;

  return (
    <Screen
      edge
      brand
      kicker="On this device"
      title={title}
      lede="Guide the test, record every trial, and keep the best score. Nothing is uploaded."
      footer={
        data.role === "athlete" && !self ? (
          <Button onClick={() => push({ name: "athletes", purpose: "self" })}>Choose profile</Button>
        ) : (
          <>
            <Button onClick={() => push({ name: "tests" })}>Start a test</Button>
            {data.role === "coach" ? (
              <Button tone="secondary" onClick={() => push({ name: "athletes", purpose: "manage" })}>
                Athletes
              </Button>
            ) : self ? (
              <Button tone="secondary" onClick={() => push({ name: "report", athleteId: self.id })}>
                My report
              </Button>
            ) : null}
          </>
        )
      }
    >
      <div className="count-row">
        <div>
          <strong>{data.role === "coach" ? "Athletes" : "Tests saved"}</strong>
          <p className="meta">{data.role === "coach" ? "Ready for a session" : "Your history on this phone"}</p>
        </div>
        <em>{data.role === "coach" ? data.athletes.length : data.assessments.filter((row) => row.athleteId === self?.id).length}</em>
      </div>

      {data.athletes.length === 0 ? (
        <div className="empty">
          <p>Add athletes before the first session, or load a sample class to learn the flow.</p>
          <div style={{ marginTop: 16 }}>
            <Button tone="secondary" onClick={addSample}>
              Load a sample class
            </Button>
          </div>
        </div>
      ) : null}

      {recent.length > 0 ? (
        <div className="section">
          <h2>Recent</h2>
          <div className="list">
            {recent.map((assessment) => {
              const athlete = data.athletes.find((row) => row.id === assessment.athleteId);
              const test = getTest(assessment.testId);
              const attempts = data.attempts.filter((row) => row.assessmentId === assessment.id);
              const best = bestTrial(test, attempts);
              const score = best?.value == null ? "No valid trial" : formatValue(test, best.value);
              return (
                <button
                  key={assessment.id}
                  type="button"
                  className="row"
                  onClick={() => athlete && push({ name: "report", athleteId: athlete.id })}
                >
                  <span className="num">{String(test.number).padStart(2, "0")}</span>
                  <span className="copy">
                    <strong>{athlete?.name ?? "Athlete"}</strong>
                    <p>
                      {test.name} · {score}
                    </p>
                  </span>
                  <ChevronIcon />
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {self && ageBand(self.dob) ? (
        <p className="history">
          {bandLabel(ageBand(self.dob)!)} · {ageInYears(self.dob)} years
        </p>
      ) : null}

      <div className="section no-print">
        <button type="button" className="row" onClick={() => push({ name: "privacy" })}>
          <ShieldIcon />
          <span className="copy">
            <strong>Privacy</strong>
            <p>Results stay in this browser.</p>
          </span>
          <ChevronIcon />
        </button>
      </div>
    </Screen>
  );
}
