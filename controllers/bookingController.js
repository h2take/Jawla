const Stripe = require("stripe");
const Booking = require("../models/bookingModel");
const Tour = require("../models/tourModel");
const catchAsync = require("../utils/catchAsync");
const AppError = require("../utils/appError");
const factory = require("./handlerFactory");

const DAY_MS = 24 * 60 * 60 * 1000;

// created on use, so the app starts even before Stripe keys are added
const getStripe = () => {
  if (!process.env.STRIPE_SECRET_KEY) {
    throw new AppError("Card payments are not configured yet", 503);
  }
  return new Stripe(process.env.STRIPE_SECRET_KEY);
};

// until the Flutter app exists, Stripe sends the user back to a small JSON route
const clientUrl = () => process.env.CLIENT_URL || "http://localhost:3000";

const createCheckoutSession = (booking, tour, user) =>
  getStripe().checkout.sessions.create({
    mode: "payment",
    client_reference_id: String(booking._id),
    customer_email: user.email,
    success_url: `${clientUrl()}/api/v1/bookings/payment-result?status=success`,
    cancel_url: `${clientUrl()}/api/v1/bookings/payment-result?status=cancelled`,
    expires_at: Math.floor(Date.now() / 1000) + 31 * 60, // Stripe's minimum is 30 minutes
    line_items: [
      {
        quantity: booking.participants,
        price_data: {
          currency: "usd",
          unit_amount: Math.round(booking.unitPrice * 100),
          product_data: { name: tour.name.en, description: tour.summary.en },
        },
      },
    ],
  });

// ================= PUBLIC =================
// GET /tours/:tourId/bookings/availability
exports.getAvailability = catchAsync(async (req, res, next) => {
  const tour = await Tour.findById(req.params.tourId).select(
    "startDates maxGroupSize status",
  );
  if (!tour || !tour.isPublic()) {
    return next(new AppError("No tour found with that ID", 404));
  }
  const availability = await Booking.availability(tour);
  res.status(200).json({
    status: "success",
    results: availability.length,
    data: { availability },
  });
});

// GET /bookings/payment-result  (where Stripe sends the user after paying)
exports.paymentResult = (req, res) => {
  const success = req.query.status === "success";
  res.status(200).json({
    status: success ? "success" : "cancelled",
    message: success
      ? "Payment received. Your booking will be confirmed in a moment."
      : "Payment was cancelled. Your booking was not confirmed.",
  });
};

// ================= USER =================
// POST /tours/:tourId/bookings
exports.createBooking = catchAsync(async (req, res, next) => {
  const tour = await Tour.findById(req.params.tourId);
  if (!tour || !tour.isPublic()) {
    return next(new AppError("No tour found with that ID", 404));
  }
  if (tour.isOwnedBy(req.user)) {
    return next(new AppError("You can't book your own tour", 403));
  }

  const booking = await Booking.reserve(tour, req.user, req.body);

  if (booking.paymentMethod === "cash") {
    return res.status(201).json({ status: "success", data: { booking } });
  }

  try {
    const session = await createCheckoutSession(booking, tour, req.user);
    booking.stripeSessionId = session.id;
    await booking.save();
    res.status(201).json({
      status: "success",
      data: { booking, checkoutUrl: session.url },
    });
  } catch (err) {
    await Booking.findByIdAndDelete(booking._id); // free the spots again
    throw err;
  }
});

// GET /users/me/bookings  and  GET /bookings/my
exports.getMyBookings = catchAsync(async (req, res, next) => {
  const bookings = await Booking.find({ user: req.user.id })
    .sort("-createdAt")
    .populate({ path: "tour", select: "name slug imageCover meetingPoint" });

  res
    .status(200)
    .json({ status: "success", results: bookings.length, data: { bookings } });
});

// PATCH /bookings/:id/cancel
exports.cancelBooking = catchAsync(async (req, res, next) => {
  const booking = await Booking.findById(req.params.id);
  const isAdmin = req.user.role === "admin";

  if (!booking || (!isAdmin && String(booking.user) !== String(req.user._id))) {
    return next(new AppError("No booking found with that ID", 404));
  }
  if (booking.status === "cancelled") {
    return next(new AppError("This booking is already cancelled", 400));
  }
  if (!isAdmin && booking.startDate.getTime() - Date.now() < DAY_MS) {
    return next(
      new AppError("Free cancellation closes 24 hours before the start", 400),
    );
  }

  // a pending card booking still has an open Stripe page: close it first,
  // otherwise the user could pay after cancelling
  if (
    booking.status === "pending" &&
    booking.paymentMethod === "card" &&
    booking.stripeSessionId
  ) {
    try {
      await getStripe().checkout.sessions.expire(booking.stripeSessionId);
    } catch (err) {
      // expire fails if the session is already finished, so look at its state
      const session = await getStripe().checkout.sessions.retrieve(
        booking.stripeSessionId,
      );
      if (session.status === "complete") {
        return next(
          new AppError(
            "Your payment is being processed. Please try again in a minute.",
            409,
          ),
        );
      }
      // already expired: nothing to close, carry on with the cancellation
    }
  }

  // refund card payments first; if it fails, the booking stays as it is
  if (booking.paid && booking.paymentIntent) {
    try {
      await getStripe().refunds.create({
        payment_intent: booking.paymentIntent,
      });
      booking.paid = false;
    } catch (err) {
      return next(
        new AppError("The refund failed. Please contact support.", 502),
      );
    }
  }

  await booking.cancel();
  res.status(200).json({ status: "success", data: { booking } });
});

// ================= GUIDE / ADMIN =================

// GET /bookings/dashboard
exports.getDashboard = catchAsync(async (req, res, next) => {
  const tours = await Tour.find()
    .ownedBy(req.user)
    .select("name status startDates maxGroupSize");

  const [toursSummary, bookings, upcoming] = await Promise.all([
    Tour.overviewForGuide(req.user),
    Booking.summaryForTours(tours.map((t) => t._id)),
    Booking.upcoming(tours.filter((t) => t.status === "approved")),
  ]);

  res.status(200).json({
    status: "success",
    data: { dashboard: { tours: toursSummary, bookings, upcoming } },
  });
});

// GET /bookings/assigned?tour=<id>&startDate=<iso>&status=confirmed
exports.getAssignedBookings = catchAsync(async (req, res, next) => {
  const { tour, startDate, status } = req.query;
  const filter = {};

  // guides only see bookings on their own tours
  let allowed = null;
  if (req.user.role !== "admin") {
    const mine = await Tour.find().ownedBy(req.user).select("_id");
    allowed = mine.map((t) => String(t._id));
  }

  if (typeof tour === "string" && tour) {
    if (allowed && !allowed.includes(tour)) {
      return next(new AppError("No tour found with that ID", 404));
    }
    filter.tour = tour;
  } else if (allowed) {
    filter.tour = { $in: allowed };
  }

  filter.status = ["pending", "confirmed", "cancelled"].includes(status)
    ? status
    : { $in: ["pending", "confirmed"] };

  if (
    typeof startDate === "string" &&
    !Number.isNaN(new Date(startDate).getTime())
  ) {
    filter.startDate = new Date(startDate);
  }

  const bookings = await Booking.find(filter)
    .sort("startDate")
    .populate({ path: "user", select: "name photo email" })
    .populate({ path: "tour", select: "name slug" });

  const totalParticipants = bookings
    .filter((b) => b.status === "confirmed")
    .reduce((sum, b) => sum + b.participants, 0);

  res.status(200).json({
    status: "success",
    results: bookings.length,
    totalParticipants,
    data: { bookings },
  });
});


// ================= STRIPE WEBHOOK =================
// needs the RAW body, so it is mounted in app.js before express.json()
exports.webhookCheckout = async (req, res) => {
  let event;
  try {
    event = getStripe().webhooks.constructEvent(
      req.body,
      req.headers["stripe-signature"],
      process.env.STRIPE_WEBHOOK_SECRET,
    );
  } catch (err) {
    return res.status(400).send(`Webhook error: ${err.message}`);
  }
  
  try {
    const session = event.data.object;
    if (
      event.type === "checkout.session.completed" &&
      session.payment_status === "paid"
    ) {
      await Booking.markPaid(session);
    }
    if (event.type === "checkout.session.expired") {
      await Booking.markExpired(session.id);
    }
  } catch (err) {
    console.error("Webhook handling failed:", err);
    return res.status(500).end(); // Stripe will retry
  }
  
  res.status(200).json({ received: true });
};

// admin only (see the routes)
exports.getAllBookings = factory.getAll(Booking, "bookings");
exports.getBooking = factory.getOne(Booking, "booking");