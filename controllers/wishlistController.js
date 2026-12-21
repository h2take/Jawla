const Wishlist = require("../models/wishlistModel");
const Tour = require("../models/tourModel");
const catchAsync = require("../utils/catchAsync");
const AppError = require("../utils/appError");

// POST /tours/:tourId/wishlist
exports.addToWishlist = catchAsync(async (req, res, next) => {
  const tour = await Tour.findById(req.params.tourId).select("status");
  if (!tour || !tour.isPublic()) {
    return next(new AppError("No tour found with that ID", 404));
  }

  const created = await Wishlist.add(req.user.id, tour._id);
  res.status(created ? 201 : 200).json({
    status: "success",
    data: { saved: true },
  });
});

// DELETE /tours/:tourId/wishlist
exports.removeFromWishlist = catchAsync(async (req, res, next) => {
  await Wishlist.remove(req.user.id, req.params.tourId);
  res.status(204).json({ status: "success", data: null });
});

// GET /users/me/wishlist
exports.getMyWishlist = catchAsync(async (req, res, next) => {
  const tours = await Wishlist.toursForUser(req.user.id);
  res
    .status(200)
    .json({ status: "success", results: tours.length, data: { tours } });
});

// GET /users/me/wishlist/ids
exports.getMyWishlistIds = catchAsync(async (req, res, next) => {
  const tourIds = await Wishlist.idsForUser(req.user.id);
  res
    .status(200)
    .json({ status: "success", results: tourIds.length, data: { tourIds } });
});
