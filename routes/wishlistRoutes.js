const express = require("express");
const wishlistController = require("../controllers/wishlistController");
const authController = require("../controllers/authController");

// mergeParams lets it read :tourId from /tours/:tourId/wishlist
const router = express.Router({ mergeParams: true });

router.use(authController.protect);

router
  .route("/")
  .post(wishlistController.addToWishlist)
  .delete(wishlistController.removeFromWishlist);

module.exports = router;
