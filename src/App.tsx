import { AppProvider, useApp } from "./app/context";
import { AthleteFormScreen } from "./screens/AthleteFormScreen";
import { AthletesScreen } from "./screens/AthletesScreen";
import { BriefScreen } from "./screens/BriefScreen";
import { ConsentScreen } from "./screens/ConsentScreen";
import { HomeScreen } from "./screens/HomeScreen";
import { PickScreen } from "./screens/PickScreen";
import { PrivacyScreen } from "./screens/PrivacyScreen";
import { ReportScreen } from "./screens/ReportScreen";
import { ReviewScreen } from "./screens/ReviewScreen";
import { RoleScreen } from "./screens/RoleScreen";
import { RunScreen } from "./screens/RunScreen";
import { TestsScreen } from "./screens/TestsScreen";

function Shell() {
  const { route } = useApp();
  switch (route.name) {
    case "role":
      return <RoleScreen />;
    case "home":
      return <HomeScreen />;
    case "athletes":
      return <AthletesScreen />;
    case "athlete-form":
      return <AthleteFormScreen />;
    case "tests":
      return <TestsScreen />;
    case "brief":
      return <BriefScreen />;
    case "pick":
      return <PickScreen />;
    case "consent":
      return <ConsentScreen />;
    case "run":
      return <RunScreen />;
    case "review":
      return <ReviewScreen />;
    case "report":
      return <ReportScreen />;
    case "privacy":
      return <PrivacyScreen />;
    default:
      return <HomeScreen />;
  }
}

export function App() {
  return (
    <AppProvider>
      <Shell />
    </AppProvider>
  );
}
