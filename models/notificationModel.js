const mongoose = require("mongoose");

// the tour name is { ar, en }: pick the language, fall back to the other one
const n = (obj, lang) => obj?.[lang] || obj?.en || obj?.ar || "";

// one entry per event: it builds the bilingual title and text
const MESSAGES = {
  // ----- traveller -----
  booking_confirmed: ({ tour }) => ({
    title: { en: "Booking confirmed", ar: "تم تأكيد الحجز" },
    body: {
      en: `Your booking for ${n(tour, "en")} is confirmed.`,
      ar: `تم تأكيد حجزك في ${n(tour, "ar")}.`,
    },
  }),
  booking_cancelled: ({ tour }) => ({
    title: { en: "Booking cancelled", ar: "تم إلغاء الحجز" },
    body: {
      en: `Your booking for ${n(tour, "en")} was cancelled.`,
      ar: `تم إلغاء حجزك في ${n(tour, "ar")}.`,
    },
  }),
  guide_application_approved: () => ({
    title: { en: "Application approved", ar: "تمت الموافقة على طلبك" },
    body: {
      en: "You are now a guide. You can create tours.",
      ar: "أصبحت الآن مرشداً ويمكنك إنشاء الجولات.",
    },
  }),
  guide_application_rejected: () => ({
    title: { en: "Application not approved", ar: "لم تتم الموافقة على طلبك" },
    body: {
      en: "Your guide application was not approved.",
      ar: "لم تتم الموافقة على طلبك للانضمام كمرشد.",
    },
  }),

  // ----- guide -----
  new_booking: ({ tour, participants }) => ({
    title: { en: "New booking", ar: "حجز جديد" },
    body: {
      en: `${participants} spot(s) booked on ${n(tour, "en")}.`,
      ar: `تم حجز ${participants} مقعد في ${n(tour, "ar")}.`,
    },
  }),
  new_review: ({ name, tour, rating }) => ({
    title: { en: "New review", ar: "تقييم جديد" },
    body: {
      en: `${name} rated ${n(tour, "en")} ${rating}/5.`,
      ar: `قيّم ${name} ${n(tour, "ar")} بـ ${rating}/5.`,
    },
  }),
  tour_approved: ({ tour }) => ({
    title: { en: "Tour approved", ar: "تمت الموافقة على الجولة" },
    body: {
      en: `${n(tour, "en")} is now live.`,
      ar: `${n(tour, "ar")} أصبحت متاحة الآن.`,
    },
  }),
  tour_rejected: ({ tour }) => ({
    title: { en: "Tour rejected", ar: "تم رفض الجولة" },
    body: {
      en: `${n(tour, "en")} was not approved.`,
      ar: `لم تتم الموافقة على ${n(tour, "ar")}.`,
    },
  }),
  guide_invitation: ({ name, tour }) => ({
    title: { en: "Tour invitation", ar: "دعوة للانضمام إلى جولة" },
    body: {
      en: `${name} invited you to guide ${n(tour, "en")}.`,
      ar: `دعاك ${name} لإرشاد ${n(tour, "ar")}.`,
    },
  }),
  guide_invitation_accepted: ({ name, tour }) => ({
    title: { en: "Invitation accepted", ar: "تم قبول الدعوة" },
    body: {
      en: `${name} joined ${n(tour, "en")}.`,
      ar: `انضم ${name} إلى ${n(tour, "ar")}.`,
    },
  }),
  guide_invitation_rejected: ({ name, tour }) => ({
    title: { en: "Invitation declined", ar: "تم رفض الدعوة" },
    body: {
      en: `${name} declined to join ${n(tour, "en")}.`,
      ar: `رفض ${name} الانضمام إلى ${n(tour, "ar")}.`,
    },
  }),

  // ----- admin -----
  admin_new_application: ({ name }) => ({
    title: { en: "New guide application", ar: "طلب مرشد جديد" },
    body: {
      en: `${name} applied to become a guide.`,
      ar: `تقدّم ${name} بطلب للانضمام كمرشد.`,
    },
  }),
  admin_new_tour: ({ tour }) => ({
    title: { en: "Tour waiting for approval", ar: "جولة بانتظار الموافقة" },
    body: {
      en: `${n(tour, "en")} needs review.`,
      ar: `${n(tour, "ar")} بحاجة إلى مراجعة.`,
    },
  }),
};

const notificationSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.ObjectId,
      ref: "User",
      required: [true, "A notification must belong to a user"],
    },
    type: { type: String, required: true },
    title: { ar: String, en: String },
    body: { ar: String, en: String },
    // ids the app needs to open the right screen: { tour, booking, ... }
    data: { type: mongoose.Schema.Types.Mixed, default: {} },
    read: { type: Boolean, default: false },
    readAt: Date,
  },
  { timestamps: true },
);

notificationSchema.index({ user: 1, createdAt: -1 });
notificationSchema.index({ user: 1, read: 1 });
// old notifications delete themselves after 90 days
notificationSchema.index(
  { createdAt: 1 },
  { expireAfterSeconds: 90 * 24 * 60 * 60 },
);

// Create a notification for one user or a list of users.
// It never throws: a failed notification must not break a booking.
notificationSchema.statics.notify = async function (
  userIds,
  type,
  params = {},
  data = {},
) {
  try {
    const ids = [...new Set([].concat(userIds).filter(Boolean).map(String))];
    if (!ids.length) return;
    const message = MESSAGES[type](params);
    await this.insertMany(
      ids.map((user) => ({ user, type, ...message, data })),
    );
  } catch (err) {
    console.error("Notification failed:", err.message);
  }
};

notificationSchema.statics.notifyAdmins = async function (type, params, data) {
  try {
    const admins = await mongoose
      .model("User")
      .find({ role: "admin" })
      .select("_id");
    await this.notify(
      admins.map((a) => a._id),
      type,
      params,
      data,
    );
  } catch (err) {
    console.error("Notification failed:", err.message);
  }
};

module.exports = mongoose.model("Notification", notificationSchema);
