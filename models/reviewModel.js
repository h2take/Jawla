const mongoose = require("mongoose");
const Tour = require("./tourModel");
const Notification = require("./notificationModel");
const escapeRegex = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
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
    // moderation: an admin can hide a review without deleting it
    status: {
      type: String,
      enum: ["published", "hidden"],
      default: "published",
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
reviewSchema.index({ status: 1, createdAt: -1 });
// show who wrote it
reviewSchema.pre(/^find/, function () {
  this.populate({ path: "user", select: "name photo" });
});

// recalculate the tour's average rating and review count
// (hidden reviews do not count)
reviewSchema.statics.calcAverageRatings = async function (tourId) {
  const stats = await this.aggregate([
    { $match: { tour: tourId, status: { $ne: "hidden" } } },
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

// rows for the admin Reviews page: search, filters, sort, paging
const ADMIN_SORTS = {
  date: "createdAt",
  rating: "rating",
  status: "status",
  tour: "tourName",
  author: "authorName",
};

reviewSchema.statics.adminList = async function (params = {}) {
  const { search, status, tour, rating, sort, order } = params;
  const page = Math.max(Number(params.page) || 1, 1);
  const limit = Math.min(Math.max(Number(params.limit) || 20, 1), 50);

  // old reviews have no status field, so "published" means "not hidden"
  const match = {};
  if (status === "published") match.status = { $ne: "hidden" };
  if (status === "hidden") match.status = "hidden";
  if (typeof tour === "string" && mongoose.isValidObjectId(tour)) {
    match.tour = new mongoose.Types.ObjectId(tour);
  }
  if (
    typeof rating === "string" &&
    ["1", "2", "3", "4", "5"].includes(rating)
  ) {
    match.rating = Number(rating);
  }

  const pipeline = [
    { $match: match },
    {
      $lookup: {
        from: "users",
        localField: "user",
        foreignField: "_id",
        as: "user",
      },
    },
    {
      $lookup: {
        from: "tours",
        localField: "tour",
        foreignField: "_id",
        as: "tour",
      },
    },
    { $unwind: { path: "$user", preserveNullAndEmptyArrays: true } },
    { $unwind: { path: "$tour", preserveNullAndEmptyArrays: true } },
    {
      $lookup: {
        from: "cities",
        localField: "tour.city",
        foreignField: "_id",
        as: "city",
      },
    },
    { $unwind: { path: "$city", preserveNullAndEmptyArrays: true } },
    {
      $addFields: {
        status: { $ifNull: ["$status", "published"] },
        authorName: "$user.name",
        tourName: "$tour.name.en",
      },
    },
  ];

  // search: review text, author name, or tour name
  if (typeof search === "string" && search.trim()) {
    const rx = new RegExp(escapeRegex(search.trim()), "i");
    pipeline.push({
      $match: {
        $or: [
          { review: rx },
          { authorName: rx },
          { tourName: rx },
          { "tour.name.ar": rx },
        ],
      },
    });
  }

  const field =
    typeof sort === "string" && Object.hasOwn(ADMIN_SORTS, sort)
      ? ADMIN_SORTS[sort]
      : "createdAt";
  const byName = field === "tourName" || field === "authorName";
  const dir = order === "asc" ? 1 : order === "desc" ? -1 : byName ? 1 : -1;

  pipeline.push(
    { $sort: { [field]: dir, _id: -1 } },
    {
      $facet: {
        rows: [
          { $skip: (page - 1) * limit },
          { $limit: limit },
          {
            $project: {
              _id: 0,
              id: "$_id",
              review: 1,
              rating: 1,
              status: 1,
              createdAt: 1,
              user: {
                id: "$user._id",
                name: "$user.name",
                photo: "$user.photo",
                email: "$user.email",
              },
              tour: {
                id: "$tour._id",
                name: "$tour.name",
                slug: "$tour.slug",
                imageCover: "$tour.imageCover",
                city: "$city.name",
              },
            },
          },
        ],
        count: [{ $count: "total" }],
      },
    },
  );

  const [result] = await this.aggregate(pipeline);
  return { reviews: result.rows, total: result.count[0]?.total || 0 };
};

// after a review is created
reviewSchema.post("save", async function () {
  await this.constructor.calcAverageRatings(this.tour);

  const tour = await Tour.findById(this.tour).select("name guides");
  const author = await mongoose.model("User").findById(this.user).select("name");
  if (tour) {
    await Notification.notify(
      tour.guides,
      "new_review",
      { name: author?.name, tour: tour.name, rating: this.rating },
      { tour: tour._id, review: this._id },
    );
  }
});

// after a review is updated or deleted (findByIdAndUpdate / findByIdAndDelete)
reviewSchema.pre(/^findOneAnd/, async function () {
  this.r = await this.model.findOne(this.getFilter());
});
reviewSchema.post(/^findOneAnd/, async function () {
  if (this.r) await this.r.constructor.calcAverageRatings(this.r.tour);
});

module.exports = mongoose.model("Review", reviewSchema);
