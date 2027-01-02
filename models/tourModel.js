const mongoose = require("mongoose");
const slugify = require("slugify");
const Category = require("./categoryModel");
const Notification = require("./notificationModel");
const LANDMARKS = require("../utils/landmarks.json").map((l) => l.id);
const bilingual = (required = false) => ({
  ar: {
    type: String,
    trim: true,
    required: required && [true, "Arabic text is required"],
  },
  en: {
    type: String,
    trim: true,
    required: required && [true, "English text is required"],
  },
});

const geoPoint = {
  type: { type: String, enum: ["Point"] },
  coordinates: [Number], // [longitude, latitude]
  address: bilingual(),
  description: bilingual(),
};

const tourSchema = new mongoose.Schema(
  {
    name: bilingual(true),
    slug: String,
    summary: bilingual(true),
    description: bilingual(),

    city: {
      type: mongoose.Schema.ObjectId,
      ref: "City",
      required: [true, "A tour must belong to a city"],
    },
    category: {
      type: String,
      required: [true, "A tour must have a category"],
      validate: {
        validator: async (val) => !!(await Category.exists({ slug: val })),
        message: "Unknown category: {VALUE}",
      },
    },
    landmarks: [
      {
        type: String,
        enum: { values: LANDMARKS, message: "Unknown landmark: {VALUE}" },
      },
    ],
    guides: [{ type: mongoose.Schema.ObjectId, ref: "User" }],
    guideInvitations: {
      type: [
        {
          guide: {
            type: mongoose.Schema.ObjectId,
            ref: "User",
            required: true,
          },
          invitedBy: {
            type: mongoose.Schema.ObjectId,
            ref: "User",
            required: true,
          },
          status: {
            type: String,
            enum: ["pending", "accepted", "rejected"],
            default: "pending",
          },
          invitedAt: { type: Date, default: Date.now },
          respondedAt: Date,
        },
      ],
      select: false,
    },
    languages: [String],

    duration: { type: Number, required: [true, "A tour must have a duration"] },
    durationUnit: { type: String, enum: ["hours", "days"], default: "hours" },
    maxGroupSize: {
      type: Number,
      required: [true, "A tour must have a group size"],
    },
    difficulty: { type: String, enum: ["easy", "medium", "difficult"] },
    cancellationPolicy: {
      type: String,
    },

    price: { type: Number, required: [true, "A tour must have a price"] },
    priceDiscount: {
      type: Number,
      validate: {
        validator: function (val) {
          // on update `this` is a query without a price: skip the check there
          return this.price === undefined || val < this.price;
        },
        message: "Discount price ({VALUE}) should be below regular price",
      },
    },

    highlights: [bilingual()],
    included: [bilingual()],
    notIncluded: [bilingual()],

    imageCover: {
      default: "default-tour.jpg",
      type: String,
      required: [true, "A tour must have a cover image"],
    },
    images: [{ url: String, caption: bilingual() }],

    startDates: [Date],
    meetingPoint: geoPoint,
    locations: [{ ...geoPoint, day: Number }],

    ratingsAverage: {
      type: Number,
      default: 0,
      min: [0, "Rating must be above 0"],
      max: [5, "Rating must be below 5.0"],
      set: (val) => Math.round(val * 10) / 10,
    },
    ratingsQuantity: { type: Number, default: 0 },
    bookingsCount: { type: Number, default: 0 },

    status: {
      type: String,
      enum: ["pending", "approved", "rejected"],
      default: "pending",
    },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  },
);

//   INDEXES
tourSchema.index({ status: 1, bookingsCount: -1 });
tourSchema.index({ city: 1, status: 1 });
tourSchema.index({ price: 1, ratingsAverage: -1 });
tourSchema.index({ slug: 1 });
tourSchema.index({ meetingPoint: "2dsphere" });

//  == VIRTUALS  ==
tourSchema.virtual("reviews", {
  ref: "Review",
  foreignField: "tour",
  localField: "_id",
  match: { status: { $ne: "hidden" } },
});

tourSchema.virtual("isTopRated").get(function () {
  return this.ratingsAverage >= 4.8 && this.ratingsQuantity >= 50;
});

tourSchema.virtual("finalPrice").get(function () {
  return this.priceDiscount ? this.price - this.priceDiscount : this.price;
});

tourSchema.virtual("nextStartDate").get(function () {
  const now = Date.now();
  const upcoming = (this.startDates || [])
    .filter((d) => d.getTime() > now)
    .sort((a, b) => a - b);
  return upcoming[0] || null;
});

//   QUERY HELPERS
// Chainable pieces: Tour.find().approved().sortBy("rating").paginate(1, 10)
const SORTS = {
  bookings: "-bookingsCount", // default = hot tours
  rating: "-ratingsAverage",
  price: "price",
  newest: "-createdAt",
};

tourSchema.query.approved = function () {
  return this.where({ status: "approved" });
};

tourSchema.query.ownedBy = function (user) {
  return user.role === "admin" ? this : this.where({ guides: user._id });
};

tourSchema.query.sortBy = function (key) {
  const sort =
    typeof key === "string" && Object.hasOwn(SORTS, key)
      ? SORTS[key]
      : SORTS.bookings;
  return this.sort(sort);
};

tourSchema.query.paginate = function (page, limit) {
  const p = Math.max(Number(page) || 1, 1);
  const l = Math.min(Math.max(Number(limit) || 10, 1), 50);
  return this.skip((p - 1) * l).limit(l);
};

//   STATICS
const escapeRegex = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const scopeToUser = (user) =>
  user.role === "admin" ? {} : { guides: user._id };
// a query value must be a plain number string, otherwise ignore it
const num = (v) =>
  typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))
    ? Number(v)
    : null;

// Public filter used by the home page (only approved tours)
tourSchema.statics.buildFilter = function (params = {}) {
  const {
    city,
    category,
    search,
    minPrice,
    maxPrice,
    minRating,
    durationUnit,
  } = params;
  const filter = { status: "approved" };

  // typeof checks stop query-injection like ?city[$ne]=x
  if (typeof city === "string" && city) filter.city = city;
  if (typeof category === "string" && category) filter.category = category;
  if (typeof params.landmark === "string" && params.landmark) {
    filter.landmarks = { $in: params.landmark.split(",") };
  }
  if (minPrice || maxPrice) {
    filter.price = {};
    if (minPrice) filter.price.$gte = Number(minPrice);
    if (maxPrice) filter.price.$lte = Number(maxPrice);
  }
  // rating: ?minRating=4.5 -> tours rated 4.5 and above
  if (
    typeof minRating === "string" &&
    minRating.trim() !== "" &&
    Number.isFinite(Number(minRating))
  ) {
    filter.ratingsAverage = { $gte: Number(minRating) };
  }

  // duration: ?durationUnit=hours&minDuration=3&maxDuration=5
  if (durationUnit === "hours" || durationUnit === "days") {
    filter.durationUnit = durationUnit;
  }
  const minDuration = num(params.minDuration);
  const maxDuration = num(params.maxDuration);
  if (minDuration !== null || maxDuration !== null) {
    filter.duration = {};
    if (minDuration !== null) filter.duration.$gte = minDuration;
    if (maxDuration !== null) filter.duration.$lte = maxDuration;
  }

  if (typeof search === "string" && search.trim()) {
    const rx = new RegExp(escapeRegex(search.trim()), "i");
    filter.$or = [{ "name.en": rx }, { "name.ar": rx }];
  }
  return filter;
};

tourSchema.statics.findPublic = function (params = {}) {
  return this.find(this.buildFilter(params))
    .sortBy(params.sort)
    .paginate(params.page, params.limit);
};

tourSchema.statics.countPublic = function (params = {}) {
  return this.countDocuments(this.buildFilter(params));
};

// Admin filter: the public filter, but any status, plus ?status= and ?guide=
tourSchema.statics.buildAdminFilter = function (params = {}) {
  const filter = this.buildFilter(params);
  delete filter.status; // the public filter forces "approved"

  if (
    typeof params.status === "string" &&
    ["pending", "approved", "rejected"].includes(params.status)
  ) {
    filter.status = params.status;
  }
  if (typeof params.guide === "string" && params.guide) {
    filter.guides = params.guide;
  }
  return filter;
};

tourSchema.statics.countsByStatus = async function () {
  const rows = await this.aggregate([
    { $group: { _id: "$status", count: { $sum: 1 } } },
  ]);
  const counts = { pending: 0, approved: 0, rejected: 0 };
  rows.forEach((r) => {
    counts[r._id] = r.count;
  });
  return counts;
};

tourSchema.statics.topTours = function (limit = 5) {
  return this.find({ status: "approved" })
    .sort("-bookingsCount")
    .limit(limit)
    .select(
      "name slug imageCover bookingsCount ratingsAverage ratingsQuantity price",
    );
};

tourSchema.statics.statsForGuide = function (user) {
  return this.aggregate([
    { $match: scopeToUser(user) },
    {
      $group: {
        _id: "$category",
        numTours: { $sum: 1 },
        numRatings: { $sum: "$ratingsQuantity" },
        numBookings: { $sum: "$bookingsCount" },
        avgRating: { $avg: "$ratingsAverage" },
        avgPrice: { $avg: "$price" },
        minPrice: { $min: "$price" },
        maxPrice: { $max: "$price" },
      },
    },
    { $sort: { numBookings: -1 } },
  ]);
};

tourSchema.statics.overviewForGuide = async function (user) {
  const [row] = await this.aggregate([
    { $match: scopeToUser(user) },
    {
      $group: {
        _id: null,
        totalTours: { $sum: 1 },
        approved: { $sum: { $cond: [{ $eq: ["$status", "approved"] }, 1, 0] } },
        pending: { $sum: { $cond: [{ $eq: ["$status", "pending"] }, 1, 0] } },
        rejected: { $sum: { $cond: [{ $eq: ["$status", "rejected"] }, 1, 0] } },
        totalReviews: { $sum: "$ratingsQuantity" },
        ratingPoints: {
          $sum: { $multiply: ["$ratingsAverage", "$ratingsQuantity"] },
        },
      },
    },
  ]);

  if (!row) {
    return {
      totalTours: 0,
      approved: 0,
      pending: 0,
      rejected: 0,
      totalReviews: 0,
      averageRating: 0,
    };
  }
  const { ratingPoints, _id, ...rest } = row;
  return {
    ...rest,
    // weighted by the number of reviews on each tour
    averageRating: row.totalReviews
      ? Math.round((ratingPoints / row.totalReviews) * 10) / 10
      : 0,
  };
};

const MONTHS = [
  "",
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

tourSchema.statics.monthlyPlan = function (user, year) {
  return this.aggregate([
    { $match: scopeToUser(user) },
    { $unwind: "$startDates" },
    {
      $match: {
        startDates: {
          $gte: new Date(`${year}-01-01`),
          $lte: new Date(`${year}-12-31`),
        },
      },
    },
    { $sort: { startDates: 1 } },
    {
      $group: {
        _id: { $month: "$startDates" },
        numTours: { $sum: 1 },
        tours: {
          $push: {
            id: "$_id",
            name: "$name",
            startDate: "$startDates",
          },
        },
      },
    },
    {
      $addFields: {
        month: "$_id",
        monthName: { $arrayElemAt: [MONTHS, "$_id"] },
      },
    },
    { $project: { _id: 0 } },
    { $sort: { month: 1 } },
  ]);
};
// find tours within a radius (in radians) of a point
tourSchema.statics.within = function (lat, lng, radius) {
  return this.find({
    meetingPoint: { $geoWithin: { $centerSphere: [[lng, lat], radius] } },
  }).approved();
};

tourSchema.statics.distancesFrom = function (lat, lng, multiplier) {
  return this.aggregate([
    {
      $geoNear: {
        near: { type: "Point", coordinates: [lng, lat] },
        distanceField: "distance",
        distanceMultiplier: multiplier,
        key: "meetingPoint",
        query: { status: "approved" },
      },
    },
    { $project: { distance: 1, name: 1 } },
  ]);
};

// Call this from the booking flow when a booking succeeds
tourSchema.statics.registerBooking = function (tourId, qty = 1) {
  return this.findByIdAndUpdate(tourId, { $inc: { bookingsCount: qty } });
};

//    INSTANCE METHODS
tourSchema.methods.isOwnedBy = function (user) {
  if (user.role === "admin") return true;
  return this.guides.some((g) => String(g._id || g) === String(user._id));
};

tourSchema.methods.isPublic = function () {
  return this.status === "approved";
};

tourSchema.methods.hasStartDate = function (date) {
  const time = new Date(date).getTime();
  return (
    !Number.isNaN(time) &&
    time > Date.now() &&
    this.startDates.some((d) => d.getTime() === time)
  );
};

//   MIDDLEWARE
// Slug from the English name (on create / save)
tourSchema.pre("save", function () {
  this.$locals.wasNew = this.isNew;
  if (this.isModified("name")) {
    this.slug = slugify(this.name.en, { lower: true });
  }
});

tourSchema.post("save", async function () {
  if (this.$locals.wasNew && this.status === "pending") {
    await Notification.notifyAdmins(
      "admin_new_tour",
      { tour: this.name },
      { tour: this._id },
    );
  }
});

// Keep the slug in sync when a tour is renamed through an update
tourSchema.pre("findOneAndUpdate", async function () {
  const update = this.getUpdate() || {};
  const nextStatus = update.status ?? update.$set?.status;
  if (nextStatus !== undefined) {
    this._before = await this.model.findOne(this.getFilter()).select("status");
  }

  const en =
    update.name?.en ??
    update["name.en"] ??
    update.$set?.name?.en ??
    update.$set?.["name.en"];
  if (en) this.set({ slug: slugify(en, { lower: true }) });

  // geo points need type: "Point" on updates too
  if (update.meetingPoint?.coordinates?.length) {
    update.meetingPoint.type = "Point";
  }
  if (Array.isArray(update.locations)) {
    update.locations.forEach((loc) => {
      if (loc.coordinates?.length) loc.type = "Point";
    });
  }
});

tourSchema.post("findOneAndUpdate", async function (tour) {
  if (!tour || !this._before || this._before.status === tour.status) return;
  if (!["approved", "rejected"].includes(tour.status)) return;
  await Notification.notify(
    tour.guides,
    tour.status === "approved" ? "tour_approved" : "tour_rejected",
    { tour: tour.name },
    { tour: tour._id },
  );
});

// for
tourSchema.pre("validate", function () {
  if (this.meetingPoint?.coordinates?.length) {
    this.meetingPoint.type = "Point";
  } else {
    this.meetingPoint = undefined;
  }

  if (Array.isArray(this.locations)) {
    this.locations.forEach((loc) => {
      if (loc.coordinates?.length) loc.type = "Point";
    });
  }
});

module.exports = mongoose.model("Tour", tourSchema);
