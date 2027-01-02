const path = require("path");
const express = require("express");
const morgan = require("morgan");
const rateLimit = require("express-rate-limit");
const helmet = require("helmet");
const cors = require("cors");
const categoryRouter = require("./routes/categoryRoutes");
const notificationRouter = require("./routes/notificationRoutes");

const AppError = require("./utils/appError");
const globalErrorHandler = require("./controllers/errorController");
const tourRouter = require("./routes/tourRoutes");
const cityRouter = require("./routes/cityRoutes");
const userRouter = require("./routes/userRoutes");
const reviewRouter = require("./routes/reviewRoutes");
const bookingController = require("./controllers/bookingController");
const bookingRouter = require("./routes/bookingRoutes");
const adminRouter = require("./routes/adminRoutes");

const app = express();

// Render sits behind a proxy: lets the rate limiter see the real client IP
app.set("trust proxy", 1);

//   1) GLOBAL MIDDLEWARES
app.use(helmet());
app.use(cors()); // also answers preflight (OPTIONS) requests
app.post(
  "/api/v1/bookings/webhook-checkout",
  express.raw({ type: "application/json" }),
  bookingController.webhookCheckout,
);

if (process.env.NODE_ENV === "development") {
  app.use(morgan("dev"));
}

// General limit for the whole API
app.use(
  "/api",
  rateLimit({
    limit: 1000,
    windowMs: 60 * 60 * 1000, // 1 hour
    message: {
      status: "fail",
      message: "Too many requests from this IP, please try again later.",
    },
  }),
);

// Stricter limit for anything password-related
const authLimiter = rateLimit({
  limit: 20,
  windowMs: 15 * 60 * 1000, // 15 minutes
  message: {
    status: "fail",
    message: "Too many attempts, please try again in 15 minutes.",
  },
});
app.use("/api/v1/users/login", authLimiter);
app.use("/api/v1/users/signup", authLimiter);
app.use("/api/v1/users/forgotPassword", authLimiter);
app.use("/api/v1/users/resetPassword", authLimiter);

app.use(express.json({ limit: "50kb" }));

// Serves uploaded images: /img/tours/..., /img/users/..., /img/cities/...
app.use(express.static(path.join(__dirname, "public")));

//   2) ROUTES
app.get("/api/v1/health", (req, res) => {
  res.json({ status: "ok" });
});
app.get("/api/v1/landmarks", (req, res) => {
  res.json({
    status: "success",
    data: { landmarks: require("./utils/landmarks.json") },
  });
});

app.use("/api/v1/tours", tourRouter);
app.use("/api/v1/cities", cityRouter);
app.use("/api/v1/users", userRouter);
app.use("/api/v1/reviews", reviewRouter);
app.use("/api/v1/bookings", bookingRouter);
app.use("/api/v1/admin", adminRouter);
app.use("/api/v1/categories", categoryRouter);
app.use("/api/v1/notifications", notificationRouter);
// Any route that didn't match above
app.use((req, res, next) => {
  next(new AppError(`Can't find ${req.originalUrl} on this server!`, 404));
});

//   3) ERROR HANDLING
app.use(globalErrorHandler);

module.exports = app;
