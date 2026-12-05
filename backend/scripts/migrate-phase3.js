const mongoose = require("mongoose");
const connectDB = require("../config/db");
const Complaint = require("../models/Complaint");
const { toGeoPoint } = require("../utils/workflow");

// old data may hold coordinates as numeric strings; blank or non-numeric values are rejected
const toNumber = (v) =>
  typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;

const readPoint = (loc) => {
  const lat = toNumber(loc?.lat);
  const lng = toNumber(loc?.lng);
  const valid = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
  return valid ? { lat, lng } : null;
};

async function migrate({ dryRun = false, log = console.warn } = {}) {
  const collection = Complaint.collection; // raw collection: Mongoose must not interfere with old documents
  const needsWork = {
    $or: [{ geo: { $exists: false } }, { statusHistory: { $exists: false } }, { statusHistory: { $size: 0 } }],
  };

  const ids = (await collection.find(needsWork, { projection: { _id: 1 } }).toArray()).map((d) => d._id);
  let updated = 0;
  let skipped = 0;

  for (let i = 0; i < ids.length; i += 500) {
    const docs = await collection.find({ _id: { $in: ids.slice(i, i + 500) } }).toArray();
    const ops = [];

    for (const doc of docs) {
      const point = readPoint(doc.location);
      if (!point) {
        log(`Skipped ${doc._id}: invalid coordinates`);
        skipped += 1;
        continue;
      }

      const $set = {};
      if (!doc.geo) $set.geo = toGeoPoint(point.lat, point.lng);
      // store the coordinates as real numbers, or map and nearby queries cannot match them
      if (typeof doc.location.lat !== "number") $set["location.lat"] = point.lat;
      if (typeof doc.location.lng !== "number") $set["location.lng"] = point.lng;

      if (!Array.isArray(doc.statusHistory) || doc.statusHistory.length === 0) {
        const history = [{ status: "Pending", by: doc.user, at: doc.createdAt, note: "" }];
        if (doc.status !== "Pending") {
          // we do not know who changed it in the past, so `by` is null
          history.push({ status: doc.status, by: null, at: doc.updatedAt || doc.createdAt, note: "" });
        }
        $set.statusHistory = history;
      }
      if (doc.resolvedAt === undefined) {
        $set.resolvedAt = doc.status === "Resolved" ? doc.updatedAt || doc.createdAt : null;
      }

      ops.push({ updateOne: { filter: { _id: doc._id }, update: { $set } } });
      updated += 1;
    }

    if (!dryRun && ops.length > 0) await collection.bulkWrite(ops);
  }

  return { scanned: ids.length, updated, skipped };
}

if (require.main === module) {
  (async () => {
    await connectDB();
    // safe by default: nothing is written unless --apply is present (it is set in package.json)
    const dryRun = !process.argv.includes("--apply");
    const result = await migrate({ dryRun });
    console.log(dryRun ? "DRY RUN, nothing was written:" : "APPLIED:", result);
    await mongoose.disconnect();
  })().catch((err) => {
    console.error("Migration failed:", err);
    process.exit(1);
  });
}

module.exports = { migrate };