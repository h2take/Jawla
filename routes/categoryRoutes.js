const express = require("express");
const categoryController = require("../controllers/categoryController");
const authController = require("../controllers/authController");

const router = express.Router();

// Public
router.get("/", categoryController.getAllCategories);
router.get("/:id", categoryController.getCategory);

// Admin only
router.use(authController.protect, authController.restrictTo("admin"));

router.post(
  "/",
  categoryController.filterCategoryBody,
  categoryController.createCategory,
);

router
  .route("/:id")
  .patch(
    categoryController.filterCategoryBody,
    categoryController.updateCategory,
  )
  .delete(
    categoryController.preventDeleteIfInUse,
    categoryController.deleteCategory,
  );

module.exports = router;
