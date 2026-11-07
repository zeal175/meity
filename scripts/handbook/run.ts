/**
 * Handbook compliance suite for AthleteVision.
 *
 * Score types (not all are "reps"):
 *   sit-ups          → legal repetitions in a 45 s window
 *   sit-reach        → furthest held centimetres (best of 3)
 *   vertical-jump    → jump−stand reach cm (best of 3)
 *   broad-jump       → line-to-heel cm (best of 3)
 *   medicine-ball    → throw metres (best of 3)
 *   sprint-30        → seconds to 0.01 (faster of 2)
 *   endurance        → 800 m finish time (1 attempt)
 *
 * Passing these proves the rule engine / attempt caps / live drafts follow the
 * handbook. They do not replace on-device camera smoke with a real athlete.
 */
import { testBroadJump } from "./broad-jump";
import { testEndurance } from "./endurance";
import { testMedicineBall } from "./medicine-ball";
import { testSitReach } from "./sit-reach";
import { testSitUps } from "./sit-ups";
import { testSprint30 } from "./sprint-30";
import { testVerticalJump } from "./vertical-jump";

const runners: Array<[string, string, () => void]> = [
  ["sit-ups", "score: legal reps / 45 s", testSitUps],
  ["sit-reach", "score: cm held 2 s (best of 3)", testSitReach],
  ["vertical-jump", "score: cm difference (best of 3)", testVerticalJump],
  ["broad-jump", "score: cm heel tape (best of 3)", testBroadJump],
  ["medicine-ball", "score: m to first contact (best of 3)", testMedicineBall],
  ["sprint-30", "score: s to 0.01 (faster of 2)", testSprint30],
  ["endurance", "score: 800 m finish time (1 attempt)", testEndurance],
];

let failed = 0;
console.log("handbook compliance (scored tests)\n");

for (const [name, score, run] of runners) {
  process.stdout.write(`[${score}]\n`);
  try {
    run();
  } catch (error) {
    failed += 1;
    const message = error instanceof Error ? error.message : String(error);
    console.error(`  ✗ ${name} — ${message}`);
  }
}

console.log("");
if (failed) {
  console.error(`handbook checks failed (${failed})`);
  process.exit(1);
}
console.log("handbook checks passed");
