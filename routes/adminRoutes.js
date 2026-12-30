const express = require("express");
const adminController = require("../controllers/adminController");
const authController = require("../controllers/authController");
const reviewController = require("../controllers/reviewController");
const router = express.Router();
const categoryController = require("../controllers/categoryController");

router.use(authController.protect, authController.restrictTo("admin"));
router.get("/categories", categoryController.getAdminCategories);
router.get("/stats", adminController.getStats);
router.get("/revenue", adminController.getRevenue);
router.get("/reviews", reviewController.getAdminReviews);
router.patch("/reviews/:id/status", reviewController.setReviewStatus);
module.exports = router;
