const dns = require("node:dns");
dns.setServers(["8.8.8.8", "8.8.4.4", "1.1.1.1"]);
dns.setDefaultResultOrder("ipv4first");
const path = require("path");
require("dotenv").config({
  path: path.join(__dirname, "..", "..", "config.env"),
});
const mongoose = require("mongoose");
const Category = require("../../models/categoryModel");

const CATEGORIES = [
  { slug: "historical", en: "Historical", ar: "تاريخية", order: 1 },
  { slug: "cultural", en: "Cultural", ar: "ثقافية", order: 2 },
  { slug: "religious", en: "Religious", ar: "دينية", order: 3 },
  { slug: "food", en: "Food", ar: "طعام", order: 4 },
  { slug: "nature", en: "Nature", ar: "طبيعة", order: 5 },
  { slug: "adventure", en: "Adventure", ar: "مغامرات", order: 6 },
  { slug: "beach", en: "Beach", ar: "شواطئ", order: 7 },
];

const DB = process.env.DATABASE.replace(
  "<PASSWORD>",
  process.env.DATABASE_PASSWORD,
);

(async () => {
  try {
    await mongoose.connect(DB);
    for (const c of CATEGORIES) {
      await Category.updateOne(
        { slug: c.slug },
        {
          $setOnInsert: {
            slug: c.slug,
            name: { en: c.en, ar: c.ar },
            order: c.order,
          },
        },
        { upsert: true },
      );
    }
    console.log(`Categories ready: ${await Category.countDocuments()}`);
  } catch (err) {
    console.error("Failed:", err);
  } finally {
    await mongoose.disconnect();
    process.exit(0);
  }
})();
