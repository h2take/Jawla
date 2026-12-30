const multer = require("multer");
const sharp = require("sharp");
const User = require("../models/userModel");
const catchAsync = require("../utils/catchAsync");
const AppError = require("../utils/appError");
const factory = require("./handlerFactory");
const APIFeatures = require("../utils/apiFeatures");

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
const PROFILE_FIELDS = [
  "bio",
  "languages",
  "phone",
  "yearsOfExperience",
  "dateOfBirth",
  "cityOfResidence",
  "previousExperience",
  "geographicalKnowledge",
  "specializations",
  "availability",
  "personalIntroduction",
  "motivation",
  "supportingDocuments",
];
const DOCUMENT_EXTENSIONS = /\.(pdf|doc|docx|jpg|jpeg|png)$/i;

const normalizeDocumentMetadata = (file, required = false) => {
  if (file === undefined && !required) return undefined;
  if (!file || typeof file !== "object" || Array.isArray(file)) return null;

  const providedName =
    typeof file.filename === "string"
      ? file.filename
      : typeof file.name === "string"
        ? file.name
        : "";
  const filename = providedName.split(/[\\/]/).pop().trim();
  const size = Number(file.size);
  if (
    !filename ||
    filename.length > 255 ||
    !DOCUMENT_EXTENSIONS.test(filename) ||
    !Number.isSafeInteger(size) ||
    size < 0
  ) {
    return null;
  }
  return { filename, size };
};

const normalizeSupportingDocuments = (documents) => {
  if (!documents || typeof documents !== "object" || Array.isArray(documents)) {
    return null;
  }
  const cv = normalizeDocumentMetadata(documents.cv, true);
  if (!cv) return null;

  const normalized = { cv, certificates: [], otherDocuments: [] };
  for (const field of ["certificates", "otherDocuments"]) {
    const files = documents[field] === undefined ? [] : documents[field];
    if (!Array.isArray(files)) return null;
    for (const file of files) {
      const metadata = normalizeDocumentMetadata(file);
      if (!metadata) return null;
      normalized[field].push(metadata);
    }
  }
  return normalized;
};

exports.applyAsGuide = catchAsync(async (req, res, next) => {
  const { role, guideProfile } = req.user;

  if (role !== "user") {
    return next(new AppError("Your account is already a guide or admin", 400));
  }
  if (guideProfile.status === "pending") {
    return next(new AppError("Your application is already under review", 400));
  }

  const application = filterObj(req.body, ...PROFILE_FIELDS);
  const supportingDocuments = normalizeSupportingDocuments(
    application.supportingDocuments,
  );
  if (!supportingDocuments) {
    return next(
      new AppError(
        "Please provide CV filename and size metadata; optional documents must include valid filenames and sizes",
        400,
      ),
    );
  }
  application.supportingDocuments = supportingDocuments;

  if (
    application.dateOfBirth !== undefined &&
    Number.isNaN(new Date(application.dateOfBirth).getTime())
  ) {
    return next(new AppError("Please provide a valid date of birth", 400));
  }
  if (
    application.specializations !== undefined &&
    (!Array.isArray(application.specializations) ||
      application.specializations.some((item) => typeof item !== "string"))
  ) {
    return next(new AppError("specializations must be an array of strings", 400));
  }

  await req.user.submitGuideApplication(application);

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

const getAccountActiveStates = async (userIds) => {
  const states = await User.aggregate([
    { $match: { _id: { $in: userIds } } },
    { $project: { active: 1 } },
  ]);
  return new Map(
    states.map((state) => [String(state._id), state.active !== false]),
  );
};

const serializeAdminUser = (user, active = user.active !== false) => {
  const data = user.toObject();
  delete data.passwordChangedAt;
  return {
    ...data,
    active,
    accountStatus: active ? "active" : "suspended",
  };
};

exports.getAllUsers = catchAsync(async (req, res) => {
  const features = new APIFeatures(
    User.find().includeInactiveAccounts(),
    req.query,
  ).filter();
  const total = await User.countDocuments(
    features.query.getFilter(),
  ).includeInactiveAccounts();

  features.sort().limitFields().paginate();
  const users = await features.query.select("+active");
  const activeStates = await getAccountActiveStates(
    users.map((user) => user._id),
  );

  res.status(200).json({
    status: "success",
    results: users.length,
    total,
    page: Number(req.query.page) || 1,
    data: {
      users: users.map((user) =>
        serializeAdminUser(user, activeStates.get(String(user._id))),
      ),
    },
  });
});

exports.getAdminUser = catchAsync(async (req, res, next) => {
  const user = await User.findById(req.params.id)
    .includeInactiveAccounts()
    .select("+active");
  if (!user) {
    return next(new AppError("No document found with that ID", 404));
  }
  const activeStates = await getAccountActiveStates([user._id]);
  res
    .status(200)
    .json({
      status: "success",
      data: {
        user: serializeAdminUser(
          user,
          activeStates.get(String(user._id)),
        ),
      },
    });
});

exports.setAccountStatus = catchAsync(async (req, res, next) => {
  const { active } = req.body;
  if (typeof active !== "boolean") {
    return next(new AppError("active must be true or false", 400));
  }
  if (!active && String(req.params.id) === String(req.user._id)) {
    return next(new AppError("You cannot suspend your own account", 400));
  }

  const result = await User.updateOne(
    { _id: req.params.id },
    { $set: { active } },
    { runValidators: true },
  );
  if (!result.matchedCount) {
    return next(new AppError("No document found with that ID", 404));
  }

  res.status(200).json({
    status: "success",
    data: {
      user: {
        id: req.params.id,
        active,
        status: active ? "active" : "suspended",
      },
    },
  });
});

exports.getUser = factory.getOne(User, "user");
exports.updateUser = factory.updateOne(User, "user");
exports.deleteUser = factory.deleteOne(User);