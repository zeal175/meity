import { useState } from "react";
import { View } from "react-native";
import { LogoMark } from "../icons";
import { useApp } from "../state";
import { Button, Choice, Field, Screen, TextField } from "../ui";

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
    reset(role === "athlete" ? { name: "athletes", purpose: "self" } : { name: "home" });
  }

  return (
    <Screen
      edge
      title="Who is holding the phone?"
      lede="One station can be the teacher’s, or an athlete recording their own tests. Results stay on this device."
      footer={<Button disabled={!name.trim() || !role} onPress={continueOn}>Continue</Button>}
    >
      <Field label="Your name">
        <TextField value={name} onChangeText={setName} />
      </Field>
      <Choice selected={role === "coach"} title="PE teacher" detail="Run the battery for a class and keep every trial." onPress={() => setRole("coach")} />
      <Choice selected={role === "athlete"} title="Athlete" detail="Record your own tests and open your report." onPress={() => setRole("athlete")} />
      <View style={{ marginTop: 28 }}>
        <LogoMark />
      </View>
    </Screen>
  );
}
