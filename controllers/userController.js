const multer = require("multer");
const sharp = require("sharp");
const User = require("../models/userModel");
const catchAsync = require("../utils/catchAsync");
const AppError = require("../utils/appError");
const factory = require("./handlerFactory");

// ===================== PHOTO UPLOAD =====================
const upload = multer({
  storage: multer.memoryStorage(),
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith("image")) cb(null, true);
    else
      cb(new AppError("Not an image! Please upload only images.", 400), false);
  },
});

exports.uploadUserPhoto = upload.single("photo");

exports.resizeUserPhoto = catchAsync(async (req, res, next) => {
  if (!req.file) return next();

  req.file.filename = `user-${req.user.id}-${Date.now()}.jpeg`;

  await sharp(req.file.buffer)
    .resize(500, 500)
    .toFormat("jpeg")
    .jpeg({ quality: 90 })
    .toFile(`public/img/users/${req.file.filename}`);

  next();
});

// ======================== HELPERS ========================
const filterObj = (obj, ...allowedFields) =>
  Object.fromEntries(
    Object.entries(obj).filter(([key]) => allowedFields.includes(key)),
  );

// ===================== MY ACCOUNT =====================
exports.getMe = (req, res, next) => {
  req.params.id = req.user.id;
  next();
};

exports.updateMe = catchAsync(async (req, res, next) => {
  // 1) Error if the user POSTs password data
  if (req.body.password || req.body.passwordConfirm) {
    return next(
      new AppError(
        "This route is not for password updates. Please use /updateMyPassword.",
        400,
      ),
    );
  }

  // 2) Only allow these fields (never role, active, etc.)
  const filteredBody = filterObj(req.body, "name", "email");
  if (req.file) filteredBody.photo = req.file.filename;

  // 3) Update the user document
  const updatedUser = await User.findByIdAndUpdate(req.user.id, filteredBody, {
    new: true,
    runValidators: true,
  });

  res.status(200).json({ status: "success", data: { user: updatedUser } });
});

exports.deleteMe = catchAsync(async (req, res, next) => {
  await User.findByIdAndUpdate(req.user.id, { active: false });
  res.status(204).json({ status: "success", data: null });
});

// ================= GUIDE APPLICATION (user) =================
const PROFILE_FIELDS = ["bio", "languages", "phone", "yearsOfExperience"];

exports.applyAsGuide = catchAsync(async (req, res, next) => {
  const { role, guideProfile } = req.user;

  if (role !== "user") {
    return next(new AppError("Your account is already a guide or admin", 400));
  }
  if (guideProfile.status === "pending") {
    return next(new AppError("Your application is already under review", 400));
  }

  await req.user.submitGuideApplication(filterObj(req.body, ...PROFILE_FIELDS));

  res.status(200).json({
    status: "success",
    message: "Application submitted. An admin will review it.",
  });
});

exports.updateGuideProfile = catchAsync(async (req, res, next) => {
  await req.user.updateGuideProfile(filterObj(req.body, ...PROFILE_FIELDS));

  res
    .status(200)
    .json({ status: "success", data: { guideProfile: req.user.guideProfile } });
});

// ================= GUIDE APPLICATION (admin) =================
exports.getGuideApplications = catchAsync(async (req, res, next) => {
  const applications = await User.pendingGuides().select(
    "name email photo guideProfile",
  );

  res.status(200).json({
    status: "success",
    results: applications.length,
    data: { applications },
  });
});

exports.reviewGuideApplication = catchAsync(async (req, res, next) => {
  const { decision } = req.body; // "approve" or "reject"
  if (!["approve", "reject"].includes(decision)) {
    return next(new AppError('decision must be "approve" or "reject"', 400));
  }

  const user = await User.findById(req.params.id);
  if (!user || user.guideProfile.status !== "pending") {
    return next(
      new AppError("No pending application found for that user", 404),
    );
  }

  if (decision === "approve") await user.approveGuide();
  else await user.rejectGuide();

  res.status(200).json({
    status: "success",
    data: {
      user: {
        id: user.id,
        role: user.role,
        guideStatus: user.guideProfile.status,
      },
    },
  });
});

// ======================= ADMIN: USERS =======================
// admins can only change these fields (never a raw password)
exports.filterAdminUpdate = (req, res, next) => {
  req.body = filterObj(req.body, "name", "email", "role");
  next();
};

exports.getAllUsers = factory.getAll(User, "users");
exports.getUser = factory.getOne(User, "user");
exports.updateUser = factory.updateOne(User, "user");
exports.deleteUser = factory.deleteOne(User);