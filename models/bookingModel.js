const mongoose = require("mongoose");
const Tour = require("./tourModel");
const AppError = require("../utils/appError");

// A pending card booking holds its spots this long. Stripe sessions expire
// after 31 minutes, so a payment can never complete after the hold is gone.
const HOLD_MS = 35 * 60 * 1000;

const bookingSchema = new mongoose.Schema(
  {
    tour: {
      type: mongoose.Schema.ObjectId,
      ref: "Tour",
      required: [true, "A booking must belong to a tour"],
    },
    user: {
      type: mongoose.Schema.ObjectId,
      ref: "User",
      required: [true, "A booking must belong to a user"],
    },
    startDate: { type: Date, required: [true, "Please choose a start date"] },
    participants: {
      type: Number,
      required: true,
      min: [1, "At least 1 participant"],
      max: [50, "At most 50 participants"],
      validate: {
        validator: Number.isInteger,
        message: "Must be a whole number",
      },
    },
    unitPrice: { type: Number, required: true }, // price per person, frozen at booking time
    totalPrice: { type: Number, required: true },
    paymentMethod: { type: String, enum: ["card", "cash"], required: true },
    paid: { type: Boolean, default: false },
    status: {
      type: String,
      enum: ["pending", "confirmed", "cancelled"],
      default: "pending",
    },
    stripeSessionId: String,
    paymentIntent: String,
    cancelledAt: Date,
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  },
);

bookingSchema.index({ user: 1, createdAt: -1 });
bookingSchema.index({ tour: 1, startDate: 1, status: 1 });
bookingSchema.index({ stripeSessionId: 1 }, { sparse: true });

// bookings that currently hold spots
const activeFilter = () => ({
  $or: [
    { status: "confirmed" },
    { status: "pending", createdAt: { $gt: new Date(Date.now() - HOLD_MS) } },
  ],
});

// ======================== STATICS ========================
bookingSchema.statics.bookedCount = async function (tourId, startDate) {
  const [row] = await this.aggregate([
    {
      $match: {
        tour: new mongoose.Types.ObjectId(String(tourId)),
        startDate: new Date(startDate),
        ...activeFilter(),
      },
    },
    { $group: { _id: null, total: { $sum: "$participants" } } },
  ]);
  return row ? row.total : 0;
};

// spots left for each upcoming date of a tour
bookingSchema.statics.availability = async function (tour) {
  const upcoming = tour.startDates.filter((d) => d.getTime() > Date.now());
  return Promise.all(
    upcoming.map(async (d) => {
      const booked = await this.bookedCount(tour._id, d);
      return {
        startDate: d,
        maxGroupSize: tour.maxGroupSize,
        booked,
        spotsLeft: Math.max(tour.maxGroupSize - booked, 0),
      };
    }),
  );
};

// all the booking rules live here
bookingSchema.statics.reserve = async function (
  tour,
  user,
  { startDate, participants, paymentMethod },
) {
  const people = Number(participants);
  if (!Number.isInteger(people) || people < 1) {
    throw new AppError(
      "participants must be a whole number of at least 1",
      400,
    );
  }
  if (!["card", "cash"].includes(paymentMethod)) {
    throw new AppError('paymentMethod must be "card" or "cash"', 400);
  }
  if (!tour.hasStartDate(startDate)) {
    throw new AppError("That start date is not available for this tour", 400);
  }

  const date = new Date(startDate);

  if (
    await this.exists({
      tour: tour._id,
      user: user._id,
      startDate: date,
      ...activeFilter(),
    })
  ) {
    throw new AppError("You already booked this tour for that date", 400);
  }

  const left = tour.maxGroupSize - (await this.bookedCount(tour._id, date));
  if (people > left) {
    throw new AppError(
      left > 0
        ? `Only ${left} spot(s) left for that date`
        : "That date is fully booked",
      400,
    );
  }

  const unitPrice = tour.finalPrice;
  const booking = await this.create({
    tour: tour._id,
    user: user._id,
    startDate: date,
    participants: people,
    unitPrice,
    totalPrice: unitPrice * people,
    paymentMethod,
    status: paymentMethod === "cash" ? "confirmed" : "pending",
  });

  if (booking.status === "confirmed") await Tour.registerBooking(tour._id);
  return booking;
};

// totals over confirmed bookings of the given tours
bookingSchema.statics.summaryForTours = async function (tourIds) {
  const [row] = await this.aggregate([
    { $match: { tour: { $in: tourIds }, status: "confirmed" } },
    {
      $group: {
        _id: null,
        bookings: { $sum: 1 },
        participants: { $sum: "$participants" },
        revenue: { $sum: "$totalPrice" },
      },
    },
  ]);
  return row
    ? { bookings: row.bookings, participants: row.participants, revenue: row.revenue }
    : { bookings: 0, participants: 0, revenue: 0 };
};

// the next upcoming dates across some tours, with spots left
bookingSchema.statics.upcoming = async function (tours, limit = 5) {
  const next = tours
    .flatMap((tour) =>
      tour.startDates
        .filter((d) => d.getTime() > Date.now())
        .map((startDate) => ({ tour, startDate })),
    )
    .sort((a, b) => a.startDate - b.startDate)
    .slice(0, limit);

  return Promise.all(
    next.map(async ({ tour, startDate }) => {
      const booked = await this.bookedCount(tour._id, startDate);
      return {
        tour: { id: tour._id, name: tour.name },
        startDate,
        maxGroupSize: tour.maxGroupSize,
        booked,
        spotsLeft: Math.max(tour.maxGroupSize - booked, 0),
      };
    }),
  );
};

// called by the Stripe webhook (safe to run twice: only a pending booking changes)
bookingSchema.statics.markPaid = async function (session) {
  const booking = await this.findOneAndUpdate(
    { _id: session.client_reference_id, status: "pending" },
    { status: "confirmed", paid: true, paymentIntent: session.payment_intent },
    { new: true },
  );
  if (booking) await Tour.registerBooking(booking.tour);
  return booking;
};

bookingSchema.statics.markExpired = function (stripeSessionId) {
  return this.findOneAndUpdate(
    { stripeSessionId, status: "pending" },
    { status: "cancelled", cancelledAt: new Date() },
  );
};

// used by the review rule: a confirmed booking whose date has passed
bookingSchema.statics.hasCompleted = function (userId, tourId) {
  return this.exists({
    user: userId,
    tour: tourId,
    status: "confirmed",
    startDate: { $lt: new Date() },
  });
};

// ================== INSTANCE METHODS ==================
bookingSchema.methods.cancel = async function () {
  const wasConfirmed = this.status === "confirmed";
  this.status = "cancelled";
  this.cancelledAt = new Date();
  await this.save();
  if (wasConfirmed) await Tour.registerBooking(this.tour, -1);
  return this;
};

module.exports = mongoose.model("Booking", bookingSchema);
