import { useState } from "react";
import { Share, Text, View } from "react-native";
import { DeviceIcon } from "../icons";
import { useApp } from "../state";
import { activeConsent, consentAllowsAssessment } from "../shared";
import { blankData } from "../storage";
import { colors } from "../theme";
import { Button, Screen } from "../ui";

export function PrivacyScreen() {
  const { data, pop, commit, replaceData, reset } = useApp();
  const [confirming, setConfirming] = useState(false);

  return (
    <Screen
      title="Privacy"
      lede="Scores stay on this phone. This version does not record video and does not send results to a server."
      onBack={pop}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, marginTop: 12 }}>
        <DeviceIcon />
        <Text style={{ fontWeight: "700", fontSize: 18 }}>On this phone</Text>
      </View>
      <Text style={{ marginTop: 16, lineHeight: 22 }}>A test can start only after capture, storage, and analysis are agreed. Under 18, the guardian is named.</Text>
      <Text style={{ marginTop: 12, lineHeight: 22 }}>Revoking consent blocks the next test. Results already saved stay until you delete them.</Text>
      <Text style={{ marginTop: 12, lineHeight: 22 }}>There is no camera model in this version, so a score is never labelled as AI.</Text>
      <Text style={{ marginTop: 28, fontSize: 13, fontWeight: "700", letterSpacing: 1.2, textTransform: "uppercase" }}>Consent you can revoke</Text>
      {data.athletes.map((athlete) => {
        const consent = activeConsent(data.consents, athlete.id);
        const open = consentAllowsAssessment(consent);
        return (
          <View key={athlete.id} style={{ marginTop: 14, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
            <View style={{ flex: 1 }}>
              <Text style={{ fontWeight: "700" }}>{athlete.name}</Text>
              <Text style={{ color: colors.muted }}>{open ? `Agreed by ${consent?.grantedBy}` : "No active consent"}</Text>
            </View>
            {open && consent ? (
              <Button
                tone="quiet"
                onPress={() =>
                  commit((draft) => {
                    const row = draft.consents.find((item) => item.id === consent.id);
                    if (row) row.revokedAt = new Date().toISOString();
                  })
                }
              >
                Revoke
              </Button>
            ) : null}
          </View>
        );
      })}
      <View style={{ marginTop: 28, gap: 10 }}>
        <Button tone="secondary" onPress={() => void Share.share({ message: JSON.stringify(data, null, 2) })}>Share data</Button>
        <Button
          tone="secondary"
          onPress={() => {
            commit((draft) => {
              draft.role = null;
            });
            reset({ name: "role" });
          }}
        >
          Switch who is holding the phone
        </Button>
        {confirming ? (
          <View style={{ gap: 10 }}>
            <Text>Delete every athlete, consent, and result on this phone?</Text>
            <Button tone="secondary" onPress={() => setConfirming(false)}>Keep</Button>
            <Button
              onPress={() => {
                replaceData(blankData());
                reset({ name: "role" });
              }}
            >
              Delete all
            </Button>
          </View>
        ) : (
          <Button tone="quiet" onPress={() => setConfirming(true)}>Delete everything on this phone</Button>
        )}
      </View>
    </Screen>
  );
}
