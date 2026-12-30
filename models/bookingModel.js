const mongoose = require("mongoose");
const Tour = require("./tourModel");
const AppError = require("../utils/appError");
const Notification = require("./notificationModel");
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

// Notify the traveller and the tour guides after a booking is confirmed.
bookingSchema.statics.notifyConfirmed = async function (booking, tour) {
  if (!tour) return;
  const params = { tour: tour.name, participants: booking.participants };
  const data = { booking: booking._id, tour: tour._id };
  await Promise.all([
    Notification.notify(booking.user, "booking_confirmed", params, data),
    Notification.notify(tour.guides, "new_booking", params, data),
  ]);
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

  if (booking.status === "confirmed") {
    await Tour.registerBooking(tour._id);
    await this.notifyConfirmed(booking, tour);
  }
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
// numbers for the admin Overview page
bookingSchema.statics.overview = async function () {
  const rows = await this.aggregate([
    {
      $group: {
        _id: { status: "$status", paid: "$paid" },
        count: { $sum: 1 },
        participants: { $sum: "$participants" },
        revenue: { $sum: "$totalPrice" },
      },
    },
  ]);

  const byStatus = { pending: 0, confirmed: 0, cancelled: 0 };
  let total = 0;
  let collected = 0;
  let participants = 0;

  rows.forEach((r) => {
    byStatus[r._id.status] += r.count;
    if (r._id.status === "confirmed") {
      total += r.revenue;
      participants += r.participants;
      if (r._id.paid) collected += r.revenue; // card payments
    }
  });

  return {
    byStatus,
    participants,
    // cash bookings are "onArrival": confirmed but not collected yet
    revenue: { total, collected, onArrival: total - collected },
  };
};

bookingSchema.statics.latest = function (limit = 5) {
  return this.find()
    .sort("-createdAt")
    .limit(limit)
    .populate({ path: "user", select: "name photo" })
    .populate({ path: "tour", select: "name slug" })
    .select("user tour participants totalPrice status paymentMethod createdAt");
};

// numbers for the admin Revenue page
// basis "booked" = by the day the booking was made, "tour" = by the tour's start date
bookingSchema.statics.revenueReport = async function (year, basis = "booked") {
  const field = basis === "tour" ? "startDate" : "createdAt";
  const from = new Date(Date.UTC(year, 0, 1));
  const to = new Date(Date.UTC(year + 1, 0, 1));
  const confirmed = { $match: { status: "confirmed" } };
  const sums = {
    bookings: { $sum: 1 },
    participants: { $sum: "$participants" },
    revenue: { $sum: "$totalPrice" },
  };

  const [report] = await this.aggregate([
    { $match: { [field]: { $gte: from, $lt: to } } },
    {
      $facet: {
        statuses: [{ $group: { _id: "$status", count: { $sum: 1 } } }],
        monthly: [
          confirmed,
          { $group: { _id: { $month: `$${field}` }, ...sums } },
        ],
        byMethod: [confirmed, { $group: { _id: "$paymentMethod", ...sums } }],
        byTour: [
          confirmed,
          { $group: { _id: "$tour", ...sums } },
          { $sort: { revenue: -1 } },
        ],
      },
    },
  ]);

  // ---- tour names, cities, categories and guides, joined here in JS ----
  const tours = await Tour.find({ _id: { $in: report.byTour.map((r) => r._id) } })
    .select("name category city guides")
    .populate("city", "name")
    .populate("guides", "name");
  const tourInfo = new Map(tours.map((t) => [String(t._id), t]));

  const cities = new Map();
  const categories = new Map();
  const guides = new Map();
  const byTour = [];

  const bump = (map, key, label, row) => {
    const cur = map.get(key) || { ...label, bookings: 0, participants: 0, revenue: 0 };
    cur.bookings += row.bookings;
    cur.participants += row.participants;
    cur.revenue += row.revenue;
    map.set(key, cur);
  };
  const top = (map, n) =>
    [...map.values()].sort((a, b) => b.revenue - a.revenue).slice(0, n);

  report.byTour.forEach((row) => {
    const tour = tourInfo.get(String(row._id));
    if (!tour) return; // the tour was deleted
    byTour.push({
      tour: { id: tour._id, name: tour.name },
      bookings: row.bookings,
      participants: row.participants,
      revenue: row.revenue,
    });
    if (tour.city) {
      bump(cities, String(tour.city._id), { city: { id: tour.city._id, name: tour.city.name } }, row);
    }
    bump(categories, tour.category, { category: tour.category }, row);
    // with several guides on one tour, each is credited the full amount
    tour.guides.forEach((g) =>
      bump(guides, String(g._id), { guide: { id: g._id, name: g.name } }, row),
    );
  });

  // ---- 12 months, with zeros for months that have no bookings ----
  const monthly = Array.from({ length: 12 }, (_, i) => {
    const row = report.monthly.find((r) => r._id === i + 1);
    return {
      month: i + 1,
      bookings: row ? row.bookings : 0,
      participants: row ? row.participants : 0,
      revenue: row ? row.revenue : 0,
    };
  });

  // ---- totals ----
  const count = (s) => (report.statuses.find((r) => r._id === s) || {}).count || 0;
  const bookings = monthly.reduce((sum, m) => sum + m.bookings, 0);
  const revenue = monthly.reduce((sum, m) => sum + m.revenue, 0);
  const decided = count("confirmed") + count("cancelled");

  return {
    year,
    basis,
    totals: {
      bookings,
      participants: monthly.reduce((sum, m) => sum + m.participants, 0),
      revenue,
      averageBookingValue: bookings ? Math.round((revenue / bookings) * 100) / 100 : 0,
      cancelled: count("cancelled"),
      cancellationRate: decided ? Math.round((count("cancelled") / decided) * 1000) / 10 : 0, // percent
    },
    monthly,
    byMethod: report.byMethod.map((r) => ({
      paymentMethod: r._id,
      bookings: r.bookings,
      revenue: r.revenue,
    })),
    byCity: top(cities, 10),
    byCategory: top(categories, 10),
    byGuide: top(guides, 10),
    byTour: byTour.slice(0, 10),
  };
};

// called by the Stripe webhook (safe to run twice: only a pending booking changes)
bookingSchema.statics.markPaid = async function (session) {
  const booking = await this.findOneAndUpdate(
    { _id: session.client_reference_id, status: "pending" },
    { status: "confirmed", paid: true, paymentIntent: session.payment_intent },
    { new: true },
  );
  if (booking) {
    await Tour.registerBooking(booking.tour);
    const tour = await Tour.findById(booking.tour).select("name guides");
    await this.notifyConfirmed(booking, tour);
  }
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
  const tour = await Tour.findById(this.tour).select("name");
  if (tour) {
    await Notification.notify(
      this.user,
      "booking_cancelled",
      { tour: tour.name },
      { booking: this._id, tour: tour._id },
    );
  }
  return this;
};

module.exports = mongoose.model("Booking", bookingSchema);
