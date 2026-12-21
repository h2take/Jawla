const mongoose = require("mongoose");
const Tour = require("./tourModel");

const reviewSchema = new mongoose.Schema(
  {
    review: {
      type: String,
      trim: true,
      required: [true, "Review can not be empty"],
      maxlength: [1000, "A review must be 1000 characters or fewer"],
    },
    rating: {
      type: Number,
      required: [true, "Please give a rating"],
      min: [1, "Rating must be at least 1"],
      max: [5, "Rating must be at most 5"],
    },
    tour: {
      type: mongoose.Schema.ObjectId,
      ref: "Tour",
      required: [true, "Review must belong to a tour"],
    },
    user: {
      type: mongoose.Schema.ObjectId,
      ref: "User",
      required: [true, "Review must belong to a user"],
    },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  },
);

// one review per user per tour
reviewSchema.index({ tour: 1, user: 1 }, { unique: true });
reviewSchema.index({ user: 1, createdAt: -1 });

// show who wrote it
reviewSchema.pre(/^find/, function () {
  this.populate({ path: "user", select: "name photo" });
});

// recalculate the tour's average rating and review count
reviewSchema.statics.calcAverageRatings = async function (tourId) {
  const stats = await this.aggregate([
    { $match: { tour: tourId } },
    {
      $group: {
        _id: "$tour",
        nRating: { $sum: 1 },
        avgRating: { $avg: "$rating" },
      },
    },
  ]);

  await Tour.findByIdAndUpdate(tourId, {
    ratingsQuantity: stats.length ? stats[0].nRating : 0,
    ratingsAverage: stats.length ? stats[0].avgRating : 0,
  });
};

// after a review is created
reviewSchema.post("save", async function () {
  await this.constructor.calcAverageRatings(this.tour);
});

// after a review is updated or deleted (findByIdAndUpdate / findByIdAndDelete)
reviewSchema.pre(/^findOneAnd/, async function () {
  this.r = await this.model.findOne(this.getFilter());
});
reviewSchema.post(/^findOneAnd/, async function () {
  if (this.r) await this.r.constructor.calcAverageRatings(this.r.tour);
});

module.exports = mongoose.model("Review", reviewSchema);
