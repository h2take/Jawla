const dns = require("node:dns");
dns.setServers(["8.8.8.8", "8.8.4.4", "1.1.1.1"]);
dns.setDefaultResultOrder("ipv4first");
const fs = require("fs");
const path = require("path");
require("dotenv").config({
  path: path.join(__dirname, "..", "..", "config.env"),
});
const mongoose = require("mongoose");
const User = require("../../models/userModel");
const City = require("../../models/cityModel");
const Tour = require("../../models/tourModel");
const Booking = require("../../models/bookingModel");

if (process.env.NODE_ENV === "production") {
  console.log("Refusing to run when NODE_ENV=production");
  process.exit(1);
}

const DB = process.env.DATABASE.replace(
  "<PASSWORD>",
  process.env.DATABASE_PASSWORD,
);

// READ JSON FILES
const read = (file) =>
  JSON.parse(fs.readFileSync(path.join(__dirname, file), "utf-8"));
const bookings = read("bookings.json");
const users = read("users.json");
const cities = read("cities.json");
const tours = read("tours.json");

// Defaults applied to every tour that doesn't set its own value
const TOUR_DEFAULTS = {
  languages: ["Arabic", "English"],
  durationUnit: "hours",
  difficulty: "easy",
  status: "approved",
  imageCover: "default-tour.jpg",
  included: [
    { en: "Licensed local guide", ar: "مرشد محلي مرخّص" },
    { en: "Bottled water", ar: "مياه معبأة" },
  ],
  notIncluded: [
    { en: "Meals (unless stated)", ar: "الوجبات (ما لم يُذكر)" },
    { en: "Tips for the guide", ar: "إكرامية المرشد" },
  ],
};

// DELETE ONLY THE SEEDED DATA (your own accounts are not touched)
const deleteData = async () => {
  const bk = await Booking.deleteMany({
    $or: [
      { _id: { $in: bookings.map((x) => x._id) } },
      { user: { $in: users.map((x) => x._id) } },
      { tour: { $in: tours.map((x) => x._id) } },
    ],
  });

  const oldCities = await City.find({
    $or: [
      { _id: { $in: cities.map((c) => c._id) } },
      { "name.en": { $in: cities.map((c) => c.name.en) } }, // e.g. a Damascus made by hand
    ],
  }).select("_id");
  const cityIds = oldCities.map((c) => c._id);

  const t = await Tour.deleteMany({
    $or: [
      { _id: { $in: tours.map((x) => x._id) } },
      { city: { $in: cityIds } },
    ],
  });
  const c = await City.deleteMany({ _id: { $in: cityIds } });
  const u = await User.deleteMany({
    $or: [
      { _id: { $in: users.map((x) => x._id) } },
      { email: { $in: users.map((x) => x.email) } },
    ],
  });
  console.log(
    `Deleted ${t.deletedCount} tours, ${c.deletedCount} cities, ${u.deletedCount} users, ${bk.deletedCount} bookings`
  );
};

// IMPORT DATA INTO DB
const importData = async () => {
  await User.create(users); // create() runs the password hashing
  await City.create(cities); // create() runs the slug hook
  await Tour.create(tours.map((t) => ({ ...TOUR_DEFAULTS, ...t })));
  await Booking.create(bookings);
  console.log("Data successfully loaded!");
};

const run = async () => {
  const mode = process.argv[2];
  if (!["--import", "--delete"].includes(mode)) {
    console.log(
      "Usage: node dev-data/data/import-dev-data.js --import | --delete",
    );
    process.exit(1);
  }

  try {
    await mongoose.connect(DB);
    await deleteData(); // always clean first, so --import can be re-run safely
    if (mode === "--import") await importData();
  } catch (err) {
    console.error("Failed:", err);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
};

run();
