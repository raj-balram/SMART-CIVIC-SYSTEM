const Complaint = require("../models/Complaint");
const { migrate } = require("../scripts/migrate-phase3");
const { startTestServer, makeUser } = require("./helpers");

let server, citizen;
beforeAll(async () => {
  server = await startTestServer();
  citizen = await makeUser("Citizen");
});
afterAll(() => server.stop());

const legacy = (location) => ({
  user: citizen.user._id,
  title: "Legacy complaint",
  description: "Created before the workflow existed.",
  category: "Road",
  image: "",
  location,
  status: "Pending",
  createdAt: new Date("2026-01-01T10:00:00Z"),
  updatedAt: new Date("2026-01-01T10:00:00Z"),
  __v: 0,
});

test("coordinates stored as numeric strings are migrated and converted to numbers; blank and nonsense ones are skipped", async () => {
  const { insertedIds } = await Complaint.collection.insertMany([
    legacy({ lat: "23.8", lng: "91.2" }),
    legacy({ lat: "", lng: "91.2" }),
    legacy({ lat: "north", lng: "91.2" }),
  ]);
  const [stringy, blank, nonsense] = Object.values(insertedIds);

  const result = await migrate({ log: () => {} });
  expect(result).toMatchObject({ updated: 1, skipped: 2 });

  const doc = await Complaint.findById(stringy).lean();
  expect(doc.location).toEqual({ lat: 23.8, lng: 91.2 });
  expect(doc.geo).toEqual({ type: "Point", coordinates: [91.2, 23.8] });

  for (const id of [blank, nonsense]) {
    expect((await Complaint.findById(id).lean()).geo).toBeUndefined();
  }
});