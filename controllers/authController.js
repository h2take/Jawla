const { promisify } = require("util");
const jwt = require("jsonwebtoken");
const catchAsync = require("../utils/catchAsync");
const User = require("../models/userModel");
const appError = require("../utils/appError");
const Email = require("../utils/email");
const MAX_RESET_ATTEMPTS = 5;
const signToken = (id) => {
  return jwt.sign({ id }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRES_IN,
  });
};

const createSendToken = (user, statusCode, req, res) => {
  const token = signToken(user._id);

  const cookieOptions = {
    expires: new Date(
      Date.now() +
        (process.env.JWT_COOKIE_EXPIRES_IN || 90) * 24 * 60 * 60 * 1000, // CHANGED: default
    ),
    httpOnly: true,
    secure: req.secure || req.headers["x-forwarded-proto"] === "https",
  };

  res.cookie("jwt", token, cookieOptions);

  // Remove password from output
  user.password = undefined;

  res.status(statusCode).json({
    status: "success",
    token,
    data: { user },
  });
};

exports.signup = catchAsync(async (req, res, next) => {
  // console.log("1. signup hit");
  // CHANGED: no role, no passwordChangedAt. Every new account is a "user"
  const newUser = await User.create({
    name: req.body.name,
    email: req.body.email,
    password: req.body.password,
    passwordConfirm: req.body.passwordConfirm,
  });
  // console.log("2. user created");

  // CHANGED: a failed email must not break signup
  const url = `${req.protocol}://${req.get("host")}/me`;
  new Email(newUser, url)
    .sendWelcome()
    .catch((err) => console.error("Welcome email failed:", err.message));
  createSendToken(newUser, 201, req, res);
});

exports.login = catchAsync(async (req, res, next) => {
  const { email, password } = req.body;
  if (typeof email !== "string" || typeof password !== "string") {
    return next(new appError("Please provide email and password!", 400));
  }
  if (!email || !password) {
    return next(new appError("Please provide email and password!", 400));
  }

  //2) Check if user exists && password is correct
  const user = await User.findOne({ email }).select("+password");
  if (!user || !(await user.correctPassword(password, user.password))) {
    return next(new appError("Incorrect email or password", 401));
  }

  //3) If everything ok, send token to client
  createSendToken(user, 200, req, res);
});

exports.logout = (req, res) => {
  res.cookie("jwt", "loggedout", {
    expires: new Date(Date.now() + 10 * 1000),
    httpOnly: true,
  });
  res.status(200).json({ status: "success" });
};

exports.protect = catchAsync(async (req, res, next) => {
  //1) Getting token and check if it's there
  let token;
  if (
    req.headers.authorization &&
    req.headers.authorization.startsWith("Bearer")
  ) {
    token = req.headers.authorization.split(" ")[1];
  } else if (req.cookies?.jwt) {
    // CHANGED: ?. so it doesn't crash when cookie-parser isn't installed
    token = req.cookies.jwt;
  }
  if (!token || token === "loggedout") {
    return next(
      new appError("You are not logged in! Please log in to get access.", 401),
    );
  }

  //2) Verification token
  let decoded;
  try {
    decoded = await promisify(jwt.verify)(token, process.env.JWT_SECRET);
  } catch (err) {
    return next(
      new appError("You are not logged in! Please log in to get access.", 401),
    );
  }

  //3) Check if user still exists
  const currentUser = await User.findById(decoded.id);
  if (!currentUser) {
    return next(
      new appError(
        "The user belonging to this token does no longer exist.",
        401,
      ),
    );
  }

  //4) Check if user changed password after the token was issued
  if (currentUser.changedPasswordAfter(decoded.iat)) {
    return next(
      new appError(
        "User recently changed their password. Please log in again.",
        401,
      ),
    );
  }

  //GRANT ACCESS TO PROTECTED ROUTE
  req.user = currentUser;
  next(); // CHANGED: removed res.locals (it was only for Pug)
});

exports.restrictTo = (...roles) => {
  return (req, res, next) => {
    // roles: ['guide', 'admin']. role = 'user'
    if (!roles.includes(req.user.role)) {
      return next(
        new appError("You do not have permission to perform this action", 403),
      );
    }
    next();
  };
};

exports.forgotPassword = catchAsync(async (req, res, next) => {
  //1) Get user based on POSTed email
  if (typeof req.body.email !== "string") {
    return next(new appError("Please provide a valid email", 400));
  }
  const genericReply = {
    status: "success",
    message: "If that email is registered, a reset code has been sent.",
  };
  //2) Generate the random reset code
  const user = await User.findOne({
    email: req.body.email.trim().toLowerCase(),
  });
  if (!user) return res.status(200).json(genericReply);
  //3) Send it to user's email
  const code = user.createPasswordResetCode();
  await user.save({ validateBeforeSave: false });
  //4) Send the email
  try {
    await new Email(user).sendPasswordResetCode(code);
    res.status(200).json(genericReply);
  } catch (err) {
    user.passwordResetToken = undefined;
    user.passwordResetExpires = undefined;
    user.passwordResetAttempts = undefined;
    await user.save({ validateBeforeSave: false });
    return next(
      new appError(
        "There was an error sending the email. Try again later!",
        500,
      ),
    );
  }
});

exports.resetPassword = catchAsync(async (req, res, next) => {
  //1) Get user based on the code and email
  const { email, code, password, passwordConfirm } = req.body;
  if (typeof email !== "string" || typeof code !== "string") {
    return next(new appError("Please provide your email and the code", 400));
  }
  // check the passwords first, so a typo doesn't use up one of the tries
  if (typeof password !== "string" || password !== passwordConfirm) {
    return next(new appError("Passwords are not the same!", 400));
  }

  // Count the attempt in the database BEFORE checking the code. The filter
  // stops matching once the limit is reached, even for parallel requests.
  const user = await User.findOneAndUpdate(
    {
      email: email.trim().toLowerCase(),
      passwordResetExpires: { $gt: Date.now() },
      passwordResetAttempts: { $lt: MAX_RESET_ATTEMPTS },
    },
    { $inc: { passwordResetAttempts: 1 } },
    { new: true },
  ).select("+passwordResetToken");

  // same message for every failure, so nothing is revealed
  if (!user || !user.correctResetCode(code.trim())) {
    return next(new appError("Code is invalid or has expired", 400));
  }
  //2) If code is correct and not expired, set the new password
  user.password = password;
  user.passwordConfirm = passwordConfirm;
  user.passwordResetToken = undefined;
  user.passwordResetExpires = undefined;
  user.passwordResetAttempts = undefined;
  await user.save();

  createSendToken(user, 200, req, res);
});

exports.updatePassword = catchAsync(async (req, res, next) => {
  //1) Get user from collection
  const user = await User.findById(req.user.id).select("+password");

  //2) Check if POSTed current password is correct
  if (!(await user.correctPassword(req.body.passwordCurrent, user.password))) {
    return next(new appError("Your current password is wrong.", 401));
  }

  //3) Update password
  user.password = req.body.password;
  user.passwordConfirm = req.body.passwordConfirm;
  await user.save();

  //4) Log user in, send JWT
  createSendToken(user, 200, req, res);
});
