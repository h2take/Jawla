const express = require("express");
const bookingController = require("../controllers/bookingController");
const authController = require("../controllers/authController");

// mergeParams lets it read :tourId from /tours/:tourId/bookings
const router = express.Router({ mergeParams: true });

// ---------- Public ----------
router.get("/availability", bookingController.getAvailability);
router.get("/payment-result", bookingController.paymentResult);

// ---------- Logged in ----------
router.use(authController.protect);

router.post("/", bookingController.createBooking);
router.get("/my", bookingController.getMyBookings);
router.get(
  "/dashboard",
  authController.restrictTo("guide", "admin"),
  bookingController.getDashboard,
);
router.get(
  "/assigned",
  authController.restrictTo("guide", "admin"),
  bookingController.getAssignedBookings,
);
router.patch("/:id/cancel", bookingController.cancelBooking);

// ---------- Admin only ----------
router.use(authController.restrictTo("admin"));
router.get("/", bookingController.getAllBookings);
router.get("/:id", bookingController.getBooking);

module.exports = router;
