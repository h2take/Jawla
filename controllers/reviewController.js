const Review = require("../models/reviewModel");
const Tour = require("../models/tourModel");
const catchAsync = require("../utils/catchAsync");
const AppError = require("../utils/appError");
const factory = require("./handlerFactory");
const Booking = require("../models/bookingModel");
const APIFeatures = require("../utils/apiFeatures");
// ---------- before create: POST /tours/:tourId/reviews ----------
exports.setTourUserIds = catchAsync(async (req, res, next) => {
  const tour = await Tour.findById(req.params.tourId);
  if (!tour || !tour.isPublic()) {
    return next(new AppError("No tour found with that ID", 404));
  }
  if (tour.isOwnedBy(req.user)) {
    return next(new AppError("You can't review your own tour", 403));
  }
  if (await Review.exists({ tour: tour._id, user: req.user.id })) {
    return next(new AppError("You have already reviewed this tour", 400));
  }

  if (!(await Booking.hasCompleted(req.user.id, tour._id))) {
    return next(
      new AppError("You can only review tours you have completed", 403),
    );
  }

  // ALWAYS set tour and user from the server, never from the body
  req.body = {
    review: req.body.review,
    rating: req.body.rating,
    tour: tour._id,
    user: req.user.id,
  };
  next();
});

// ---------- before update / delete ----------
exports.checkReviewOwner = catchAsync(async (req, res, next) => {
  const review = await Review.findById(req.params.id);
  if (!review) return next(new AppError("No review found with that ID", 404));

  const ownerId = String(review.user._id || review.user);
  if (req.user.role !== "admin" && ownerId !== String(req.user._id)) {
    return next(new AppError("You can only change your own reviews", 403));
  }
  next();
});

// only the text and the rating can be edited
exports.filterReviewBody = (req, res, next) => {
  req.body = Object.fromEntries(
    Object.entries(req.body).filter(
      ([key, value]) =>
        ["review", "rating"].includes(key) && value !== undefined,
    ),
  );
  next();
};

// ---------- "my reviews" page ----------
exports.getMyReviews = catchAsync(async (req, res, next) => {
  const reviews = await Review.find({ user: req.user.id })
    .sort("-createdAt")
    .populate({ path: "tour", select: "name slug imageCover" });

  res
    .status(200)
    .json({ status: "success", results: reviews.length, data: { reviews } });
});

exports.getAllReviews = catchAsync(async (req, res, next) => {
  const filter = { status: { $ne: "hidden" } };
  if (req.params.tourId) filter.tour = req.params.tourId;

  const query = { ...req.query };
  delete query.status; // nobody can ask the public API for hidden reviews

  const features = new APIFeatures(Review.find(filter), query).filter();
  const total = await Review.countDocuments(features.query.getFilter());
  features.sort().limitFields().paginate();
  const reviews = await features.query;

  res.status(200).json({
    status: "success",
    results: reviews.length,
    total,
    page: Number(req.query.page) || 1,
    data: { reviews },
  });
});

exports.getReview = catchAsync(async (req, res, next) => {
  const review = await Review.findOne({
    _id: req.params.id,
    status: { $ne: "hidden" },
  });
  if (!review) return next(new AppError("No review found with that ID", 404));
  res.status(200).json({ status: "success", data: { review } });
});

// ---------- ADMIN ----------
// GET /admin/reviews?search=&status=published|hidden&rating=&tour=&sort=&order=&page=
exports.getAdminReviews = catchAsync(async (req, res, next) => {
  const { reviews, total } = await Review.adminList(req.query);
  res.status(200).json({
    status: "success",
    results: reviews.length,
    total,
    page: Number(req.query.page) || 1,
    data: { reviews },
  });
});

// PATCH /admin/reviews/:id/status   body: { "status": "hidden" | "published" }
exports.setReviewStatus = catchAsync(async (req, res, next) => {
  const { status } = req.body;
  if (!["published", "hidden"].includes(status)) {
    return next(new AppError('status must be "published" or "hidden"', 400));
  }
  // findByIdAndUpdate triggers your existing hook, which recalculates the tour's rating
  const review = await Review.findByIdAndUpdate(
    req.params.id,
    { status },
    { new: true, runValidators: true },
  );
  if (!review) return next(new AppError("No review found with that ID", 404));
  res.status(200).json({ status: "success", data: { review } });
});

// ---------- factory handlers ----------
exports.createReview = factory.createOne(Review, "review");
exports.updateReview = factory.updateOne(Review, "review");
exports.deleteReview = factory.deleteOne(Review);
