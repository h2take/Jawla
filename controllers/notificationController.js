const Notification = require("../models/notificationModel");
const catchAsync = require("../utils/catchAsync");
const AppError = require("../utils/appError");

// GET /notifications?unread=true&page=1&limit=20
exports.getMyNotifications = catchAsync(async (req, res, next) => {
  const filter = { user: req.user._id };
  if (req.query.unread === "true") filter.read = false;

  const page = Math.max(Number(req.query.page) || 1, 1);
  const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 50);

  const [notifications, total, unread] = await Promise.all([
    Notification.find(filter)
      .sort("-createdAt -_id")
      .skip((page - 1) * limit)
      .limit(limit),
    Notification.countDocuments(filter),
    Notification.countDocuments({ user: req.user._id, read: false }),
  ]);

  res.status(200).json({
    status: "success",
    results: notifications.length,
    total,
    unread, // the number for the bell badge
    page,
    data: { notifications },
  });
});

// GET /notifications/unread-count
exports.getUnreadCount = catchAsync(async (req, res, next) => {
  const count = await Notification.countDocuments({
    user: req.user._id,
    read: false,
  });
  res.status(200).json({ status: "success", data: { count } });
});

// PATCH /notifications/:id/read
exports.markRead = catchAsync(async (req, res, next) => {
  const notification = await Notification.findOneAndUpdate(
    { _id: req.params.id, user: req.user._id },
    { read: true, readAt: new Date() },
    { new: true },
  );
  if (!notification) {
    return next(new AppError("No notification found with that ID", 404));
  }
  res.status(200).json({ status: "success", data: { notification } });
});

// PATCH /notifications/read-all
exports.markAllRead = catchAsync(async (req, res, next) => {
  const result = await Notification.updateMany(
    { user: req.user._id, read: false },
    { read: true, readAt: new Date() },
  );
  res
    .status(200)
    .json({ status: "success", data: { updated: result.modifiedCount } });
});

// DELETE /notifications/:id
exports.deleteNotification = catchAsync(async (req, res, next) => {
  const result = await Notification.deleteOne({
    _id: req.params.id,
    user: req.user._id,
  });
  if (!result.deletedCount) {
    return next(new AppError("No notification found with that ID", 404));
  }
  res.status(204).json({ status: "success", data: null });
});
