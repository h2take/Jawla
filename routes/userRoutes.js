const express = require("express");
const authController = require("../controllers/authController");
const userController = require("../controllers/userController");
const reviewController = require("../controllers/reviewController");
const bookingController = require("../controllers/bookingController");
const wishlistController = require("../controllers/wishlistController");
const router = express.Router();

// ---------- Public ----------
router.post("/signup", authController.signup);
router.post("/login", authController.login);
router.post("/forgotPassword", authController.forgotPassword);
router.post("/resetPassword", authController.resetPassword);

// ---------- Everything below needs a logged-in user ----------
router.use(authController.protect);
router.get("/me/wishlist", wishlistController.getMyWishlist);
router.get("/me/wishlist/ids", wishlistController.getMyWishlistIds);
router.get("/me/bookings", bookingController.getMyBookings);
router.patch("/updateMyPassword", authController.updatePassword);
router.get("/me", userController.getMe, userController.getUser);
router.patch(
  "/updateMe",
  userController.uploadUserPhoto,
  userController.resizeUserPhoto,
  userController.updateMe,
);
router.get("/me/reviews", reviewController.getMyReviews);
router.delete("/deleteMe", userController.deleteMe);

// guide application
router.post("/me/guide-application", userController.applyAsGuide);
router.patch(
  "/me/guide-profile",
  authController.restrictTo("guide"),
  userController.updateGuideProfile,
);

// ---------- Admin only ----------
router.use(authController.restrictTo("admin"));

router.get("/guide-applications", userController.getGuideApplications);
router.patch("/guide-applications/:id", userController.reviewGuideApplication);
router.patch("/:id/status", userController.setAccountStatus);

router.get("/", userController.getAllUsers);

router
  .route("/:id")
  .get(userController.getAdminUser)
  .patch(userController.filterAdminUpdate, userController.updateUser)
  .delete(userController.deleteUser);

module.exports = router;
