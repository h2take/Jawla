const User = require("../models/userModel");
const Tour = require("../models/tourModel");
const Booking = require("../models/bookingModel");
const catchAsync = require("../utils/catchAsync");
const AppError = require("../utils/appError");

// GET /admin/stats
exports.getStats = catchAsync(async (req, res, next) => {
  const [
    users,
    tours,
    bookings,
    pendingApplications,
    topTours,
    latestBookings,
  ] = await Promise.all([
    User.countsByRole(),
    Tour.countsByStatus(),
    Booking.overview(),
    User.pendingGuidesCount(),
    Tour.topTours(5),
    Booking.latest(5),
  ]);

  const { revenue, ...bookingStats } = bookings;

  res.status(200).json({
    status: "success",
    data: {
      stats: {
        users,
        tours,
        bookings: bookingStats,
        revenue,
        // for the badge on the Approvals page
        pending: {
          tours: tours.pending,
          guideApplications: pendingApplications,
        },
        topTours,
        latestBookings,
      },
    },
  });
});

// GET /admin/revenue?year=2027&basis=booked|tour
exports.getRevenue = catchAsync(async (req, res, next) => {
  const year =
    req.query.year === undefined
      ? new Date().getFullYear()
      : Number(req.query.year);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    return next(new AppError("Please provide a valid year", 400));
  }
  const basis = req.query.basis === "tour" ? "tour" : "booked";

  const report = await Booking.revenueReport(year, basis);
  res.status(200).json({ status: "success", data: { report } });
});
