import { ActivityIndicator, View } from "react-native";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AppProvider, screenKey, useApp } from "./src/state";
import { colors } from "./src/theme";
import { AthletesScreen } from "./src/screens/AthletesScreen";
import { AthleteFormScreen } from "./src/screens/AthleteFormScreen";
import { BriefScreen } from "./src/screens/BriefScreen";
import { ConsentScreen } from "./src/screens/ConsentScreen";
import { HomeScreen } from "./src/screens/HomeScreen";
import { PickScreen } from "./src/screens/PickScreen";
import { PrivacyScreen } from "./src/screens/PrivacyScreen";
import { ReportScreen } from "./src/screens/ReportScreen";
import { ReviewScreen } from "./src/screens/ReviewScreen";
import { RoleScreen } from "./src/screens/RoleScreen";
import { RunScreen } from "./src/screens/RunScreen";
import { TestsScreen } from "./src/screens/TestsScreen";

function Shell() {
  const { ready, route } = useApp();
  if (!ready) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.paper, alignItems: "center", justifyContent: "center" }}>
        <ActivityIndicator color={colors.ink} />
      </View>
    );
  }
  switch (route.name) {
    case "role":
      return <RoleScreen key={screenKey(route)} />;
    case "home":
      return <HomeScreen key={screenKey(route)} />;
    case "athletes":
      return <AthletesScreen key={screenKey(route)} />;
    case "athlete-form":
      return <AthleteFormScreen key={screenKey(route)} />;
    case "tests":
      return <TestsScreen key={screenKey(route)} />;
    case "brief":
      return <BriefScreen key={screenKey(route)} />;
    case "pick":
      return <PickScreen key={screenKey(route)} />;
    case "consent":
      return <ConsentScreen key={screenKey(route)} />;
    case "run":
      return <RunScreen key={screenKey(route)} />;
    case "review":
      return <ReviewScreen key={screenKey(route)} />;
    case "report":
      return <ReportScreen key={screenKey(route)} />;
    case "privacy":
      return <PrivacyScreen key={screenKey(route)} />;
    default:
      return <HomeScreen key={screenKey(route)} />;
  }
}

export default function App() {
  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      <AppProvider>
        <Shell />
      </AppProvider>
    </SafeAreaProvider>
  );
}
