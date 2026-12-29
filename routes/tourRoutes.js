const express = require("express");
const tourController = require("../controllers/tourController");
const authController = require("./../controllers/authController");
const reviewRouter = require("./reviewRoutes");
const bookingRouter = require("./bookingRoutes");
const wishlistRouter = require("./wishlistRoutes");
const router = express.Router();
router.use("/:tourId/bookings", bookingRouter);

const guideOrAdmin = [
  authController.protect,
  authController.restrictTo("guide", "admin"),
];

router.use("/:tourId/wishlist", wishlistRouter);

//  Nested: /tours/:tourId/reviews
router.use("/:tourId/reviews", reviewRouter);

//  Public
router.get("/", tourController.getAllTours);

router.get(
  "/tours-within/:distance/center/:latlng/unit/:unit",
  tourController.getToursWithin,
);
router.get("/distances/:latlng/unit/:unit", tourController.getDistances);

//  Guide / admin (fixed paths first)
router.get("/my-tours", guideOrAdmin, tourController.getMyTours);
router.get("/my-tours/:id", guideOrAdmin, tourController.getMyTour);
router.get(
  "/my-invitations",
  authController.protect,
  authController.restrictTo("guide"),
  tourController.getMyGuideInvitations,
);
router.get(
  "/:id/invitable-guides",
  authController.protect,
  authController.restrictTo("guide"),
  tourController.getInvitableGuides,
);
router.get(
  "/admin",
  authController.protect,
  authController.restrictTo("admin"),
  tourController.getAdminTours,
);
router.get(
  "/admin/status-pending",
  authController.protect,
  authController.restrictTo("admin"),
  (req, res, next) => {
    req.query.status = "pending";
    next();
  },
  tourController.getAdminTours,
);
router.get(
  "/admin/status-approved",
  authController.protect,
  authController.restrictTo("admin"),
  (req, res, next) => {
    req.query.status = "approved";
    next();
  },
  tourController.getAdminTours,
);
router.get(
  "/admin/status-rejected",
  authController.protect,
  authController.restrictTo("admin"),
  (req, res, next) => {
    req.query.status = "rejected";
    next();
  },
  tourController.getAdminTours,
);
router.get("/tour-stats", guideOrAdmin, tourController.getTourStats);
router.get("/monthly-plan/:year", guideOrAdmin, tourController.getMonthlyPlan);

router.post(
  "/",
  guideOrAdmin,
  tourController.filterTourBody,
  tourController.setTourGuide,
  tourController.checkGuideTourSchedule,
  tourController.createTour,
);
router.post(
  "/",
  guideOrAdmin,
  tourController.resolveCategory,
  tourController.filterTourBody,
  tourController.setTourGuide,
  tourController.createTour,
);

router.post(
  "/:id/invitations",
  authController.protect,
  authController.restrictTo("guide"),
  tourController.inviteGuide,
);
router.patch(
  "/:id/invitations/:invitationId",
  authController.protect,
  authController.restrictTo("guide"),
  tourController.respondToGuideInvitation,
);

// Images are uploaded separately from the JSON data
router.patch(
  "/:id/images",
  guideOrAdmin,
  tourController.restrictToOwner,
  tourController.uploadTourImages,
  tourController.resizeTourImages,
  tourController.updateTour,
);

//  Single tour (keep last)
router
  .route("/:id")
  .get(tourController.getTour)
  .patch(
    guideOrAdmin,
    tourController.restrictToOwner,
    tourController.resolveCategory,
    tourController.filterTourBody,
    tourController.updateTour,
  )
  .delete(
    guideOrAdmin,
    tourController.restrictToOwner,
    tourController.deleteTour,
  );

module.exports = router;
