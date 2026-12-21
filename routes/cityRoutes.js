const express = require("express");
const cityController = require("../controllers/cityController");
const authController = require("./../controllers/authController");

const router = express.Router();

//  Public
router.get("/", cityController.getAllCities);
router.get("/:id", cityController.getCity);

//  Admin only
router.use(authController.protect, authController.restrictTo("admin"));

router.post("/", cityController.createCity);

router.patch(
  "/:id/image",
  cityController.uploadCityImage,
  cityController.resizeCityImage,
  cityController.updateCity,
);

router
  .route("/:id")
  .patch(cityController.updateCity)
  .delete(cityController.preventDeleteIfHasTours, cityController.deleteCity);

module.exports = router;
