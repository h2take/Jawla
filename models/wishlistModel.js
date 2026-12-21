const mongoose = require("mongoose");

// what a tour card needs, same idea as CARD_FIELDS in the tour controller
const CARD_FIELDS =
  "name slug summary imageCover price priceDiscount duration durationUnit category city ratingsAverage ratingsQuantity bookingsCount startDates";

const wishlistSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.ObjectId,
      ref: "User",
      required: [true, "A wishlist item must belong to a user"],
    },
    tour: {
      type: mongoose.Schema.ObjectId,
      ref: "Tour",
      required: [true, "A wishlist item must belong to a tour"],
    },
  },
  { timestamps: true },
);

// a user can save a tour only once; also makes the list query fast
wishlistSchema.index({ user: 1, tour: 1 }, { unique: true });
wishlistSchema.index({ user: 1, createdAt: -1 });

// ======================== STATICS ========================
// returns true if it was newly saved, false if it was already there
wishlistSchema.statics.add = async function (userId, tourId) {
  const result = await this.updateOne(
    { user: userId, tour: tourId },
    { $setOnInsert: { user: userId, tour: tourId } },
    { upsert: true },
  );
  return result.upsertedCount === 1;
};

wishlistSchema.statics.remove = function (userId, tourId) {
  return this.deleteOne({ user: userId, tour: tourId });
};

// the tours on the wishlist page, newest saved first
wishlistSchema.statics.toursForUser = async function (userId) {
  const items = await this.find({ user: userId })
    .sort("-createdAt")
    .populate({
      path: "tour",
      match: { status: "approved" }, // hides tours that are no longer public
      select: CARD_FIELDS,
      populate: { path: "city", select: "name slug" },
    });
  // a hidden or deleted tour comes back as null: drop those
  return items.map((item) => item.tour).filter(Boolean);
};

wishlistSchema.statics.idsForUser = function (userId) {
  return this.distinct("tour", { user: userId });
};

module.exports = mongoose.model("Wishlist", wishlistSchema);
