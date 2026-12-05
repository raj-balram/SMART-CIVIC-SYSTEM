const mongoose = require("mongoose");
const env = require("../config/env");

// READ-ONLY. No models are imported, so Mongoose cannot create or change anything.
const EXPECTED_INDEXES = [
  { _id: 1 },
  { user: 1, createdAt: -1 },
  { status: 1, createdAt: -1, _id: -1 },
  { category: 1, status: 1 },
  { createdAt: -1, _id: -1 },
  { resolvedAt: 1 },
  { geo: "2dsphere" },
  { supportCount: -1, createdAt: -1, _id: -1 },
  { status: 1, dueAt: 1 },
  { "location.lat": 1, "location.lng": 1 },
].map((k) => JSON.stringify(k));

let failed = 0;
const check = (label, ok, hint) => {
  console.log(`${ok ? "OK  " : "TODO"}  ${label}${ok ? "" : `   -> ${hint}`}`);
  if (!ok) failed += 1;
};

async function main() {
  await mongoose.connect(env.MONGO_URI);
  const complaints = mongoose.connection.collection("complaints");
  const users = mongoose.connection.collection("users");

  const total = await complaints.countDocuments({});
  console.log(`complaints: ${total}, users: ${await users.countDocuments({})}\n`);

  const missing = (filter) => complaints.countDocuments(filter);
  const noGeo = await missing({ geo: { $exists: false } });
  const noHistory = await missing({
    $or: [{ statusHistory: { $exists: false } }, { statusHistory: { $size: 0 } }],
  });
  const noResolvedAt = await missing({ resolvedAt: { $exists: false } });
  const noDueAt = await missing({ dueAt: { $exists: false } });
  const badEmails = await users.countDocuments({ email: { $regex: "[A-Z]|^\\s|\\s$" } });
  const admins = await users.countDocuments({ role: "admin" });

  check(`complaints without a GeoJSON point: ${noGeo}`, noGeo === 0, "npm run migrate:phase3");
  check(`complaints without status history: ${noHistory}`, noHistory === 0, "npm run migrate:phase3");
  check(`complaints without resolvedAt: ${noResolvedAt}`, noResolvedAt === 0, "npm run migrate:phase3");
  check(`complaints without a target date: ${noDueAt}`, noDueAt === 0, "npm run migrate:phase5");
  check(`emails with capital letters or spaces: ${badEmails}`, badEmails === 0, "npm run normalize-emails");
  check(`admin accounts: ${admins}`, admins >= 1, "npm run create-admin");

  const indexes = await complaints.indexes();
  const keys = indexes.map((i) => JSON.stringify(i.key));
  const hasText = indexes.some((i) => i.name === "complaint_text");
  const missingIdx = EXPECTED_INDEXES.filter((k) => !keys.includes(k));
  const leftovers = indexes.filter(
    (i) => i.name !== "complaint_text" && !EXPECTED_INDEXES.includes(JSON.stringify(i.key))
  );

  check(`missing indexes: ${missingIdx.length + (hasText ? 0 : 1)}`, missingIdx.length === 0 && hasText, "npm run sync-indexes");
  check(`leftover old indexes: ${leftovers.length}`, leftovers.length === 0, "npm run sync-indexes");

  console.log(failed === 0 ? "\nROLLOUT COMPLETE" : `\n${failed} item(s) left`);
  await mongoose.disconnect();
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("Failed:", err.message);
  process.exit(1);
});