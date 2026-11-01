import { useState } from "react";
import { useApp } from "../app/context";
import { ClipboardIcon, LogoMark, PersonIcon } from "../ui/icons";
import { Button, Field, Screen } from "../ui/ui";

export function RoleScreen() {
  const { data, commit, reset } = useApp();
  const [name, setName] = useState(data.personName);
  const [role, setRole] = useState<"coach" | "athlete" | null>(data.role);

  function continueOn() {
    if (!name.trim() || !role) return;
    commit((draft) => {
      draft.personName = name.trim();
      draft.role = role;
    });
    if (role === "athlete") {
      reset({ name: "athletes", purpose: "self" });
      return;
    }
    reset({ name: "home" });
  }

  return (
    <Screen
      edge
      title="Who is holding the phone?"
      lede="One station can be the teacher’s, or an athlete recording their own tests. Results stay on this device."
      footer={
        <Button tone="primary" disabled={!name.trim() || !role} onClick={continueOn}>
          Continue
        </Button>
      }
    >
      <Field label="Your name">
        <input value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" />
      </Field>
      <div className="choices">
        <button
          type="button"
          className="choice"
          aria-pressed={role === "coach"}
          onClick={() => setRole("coach")}
        >
          <ClipboardIcon />
          <span>
            <strong>PE teacher</strong>
            <p>Run the battery for a class and keep every trial.</p>
          </span>
        </button>
        <button
          type="button"
          className="choice"
          aria-pressed={role === "athlete"}
          onClick={() => setRole("athlete")}
        >
          <PersonIcon />
          <span>
            <strong>Athlete</strong>
            <p>Record your own tests and open your report.</p>
          </span>
        </button>
      </div>
      <div className="logo-row" style={{ marginTop: 28 }}>
        <LogoMark />
        <span>AthleteVision</span>
      </div>
    </Screen>
  );
}
