const express = require("express");
const reviewController = require("../controllers/reviewController");
const authController = require("../controllers/authController");

const router = express.Router({ mergeParams: true });

// public: GET /tours/:tourId/reviews and GET /reviews
router.get("/", reviewController.getAllReviews);
router.get("/:id", reviewController.getReview);

router.use(authController.protect);

router.post(
  "/",
  reviewController.setTourUserIds,
  reviewController.createReview,
);

router
  .route("/:id")
  .patch(
    reviewController.checkReviewOwner,
    reviewController.filterReviewBody,
    reviewController.updateReview,
  )
  .delete(reviewController.checkReviewOwner, reviewController.deleteReview);

module.exports = router;
