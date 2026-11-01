import type { Athlete, Consent } from "./types";

const roster: Array<Omit<Athlete, "id"> & { id: string }> = [
  {
    id: "sample-aisha",
    externalId: "ATH-001",
    name: "Aisha Khan",
    dob: "2016-04-12",
    sex: "female",
    organisation: "Demo School",
    guardianName: "Farah Khan",
  },
  {
    id: "sample-rohan",
    externalId: "ATH-002",
    name: "Rohan Mehta",
    dob: "2015-06-01",
    sex: "male",
    organisation: "Demo School",
    guardianName: "Anita Mehta",
  },
  {
    id: "sample-meera",
    externalId: "ATH-003",
    name: "Meera Iyer",
    dob: "2013-03-15",
    sex: "female",
    organisation: "Demo School",
    guardianName: "Lakshmi Iyer",
  },
  {
    id: "sample-arjun",
    externalId: "ATH-004",
    name: "Arjun Das",
    dob: "2012-11-01",
    sex: "male",
    organisation: "Demo School",
    guardianName: "Suresh Das",
  },
];

export function sampleAthletes(): Athlete[] {
  return roster.map((athlete) => ({ ...athlete }));
}

export function sampleConsents(now = new Date().toISOString()): Consent[] {
  return roster.map((athlete) => ({
    id: `consent-${athlete.id}`,
    athleteId: athlete.id,
    grantedBy: athlete.guardianName,
    scopes: { capture: true, storage: true, analysis: true, sharing: false },
    grantedAt: now,
    revokedAt: null,
  }));
}
