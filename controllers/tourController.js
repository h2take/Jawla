const multer = require("multer");
const mongoose = require("mongoose");
const sharp = require("sharp");
const Tour = require("./../models/tourModel");
const User = require("./../models/userModel");
const catchAsync = require("./../utils/catchAsync");
const AppError = require("./../utils/appError");
const factory = require("./handlerFactory");
const Category = require("./../models/categoryModel");
const Notifications = require("./../models/notificationModel");
const tourDurationMs = (tour) =>
  tour.duration * (tour.durationUnit === "days" ? 24 : 1) * 60 * 60 * 1000;

const findScheduleConflict = (tour, otherTours) => {
  const durationMs = tourDurationMs(tour);

  for (const startDate of tour.startDates || []) {
    const start = new Date(startDate).getTime();
    const end = start + durationMs;

    for (const otherTour of otherTours) {
      const otherDurationMs = tourDurationMs(otherTour);
      for (const otherStartDate of otherTour.startDates || []) {
        const otherStart = new Date(otherStartDate).getTime();
        const otherEnd = otherStart + otherDurationMs;

        if (start < otherEnd && otherStart < end) {
          return { tour: otherTour, startDate: otherStartDate };
        }
      }
    }
  }

  return null;
};

const scheduleConflictMessage = (conflict) => {
  const tourName =
    conflict.tour.name?.en || conflict.tour.name?.ar || "another tour";
  const startTime = new Date(conflict.startDate).toISOString();
  return `This overlaps with your tour "${tourName}" scheduled for ${startTime}. Choose a different start time.`;
};

//   IMAGE UPLOAD
const IMAGE_EXT = /\.(jpe?g|png|webp|gif)$/i;

const upload = multer({
  storage: multer.memoryStorage(),
  fileFilter: (req, file, cb) => {
    const isImageMime = file.mimetype.startsWith("image/");
    const isOctetWithImageExt =
      file.mimetype === "application/octet-stream" &&
      IMAGE_EXT.test(file.originalname);

    if (isImageMime || isOctetWithImageExt) cb(null, true);
    else
      cb(new AppError("Not an image! Please upload only images.", 400), false);
  },
});

exports.uploadTourImages = upload.fields([
  { name: "imageCover", maxCount: 1 },
  { name: "images", maxCount: 8 },
]);

const saveImage = async (buffer, filename) => {
  await sharp(buffer)
    .resize(2000, 1333)
    .toFormat("jpeg")
    .jpeg({ quality: 90 })
    .toFile(`public/img/tours/${filename}`);
  return filename;
};

exports.resizeTourImages = catchAsync(async (req, res, next) => {
  if (!req.files || (!req.files.imageCover && !req.files.images)) {
    return next(new AppError("Please upload an imageCover and/or images", 400));
  }

  const data = {};

  if (req.files.imageCover) {
    data.imageCover = await saveImage(
      req.files.imageCover[0].buffer,
      `tour-${req.params.id}-${Date.now()}-cover.jpeg`,
    );
  }

  if (req.files.images) {
    // note: this replaces the whole images array
    data.images = await Promise.all(
      req.files.images.map(async (file, i) => ({
        url: await saveImage(
          file.buffer,
          `tour-${req.params.id}-${Date.now()}-${i + 1}.jpeg`,
        ),
      })),
    );
  }

  req.body = data; // only the image fields, nothing else from the client
  next();
});

// SECURITY / OWNERSHIP
const GUIDE_FIELDS = [
  "name",
  "summary",
  "description",
  "city",
  "category",
  "languages",
  "duration",
  "durationUnit",
  "maxGroupSize",
  "difficulty",
  "cancellationPolicy",
  "price",
  "priceDiscount",
  "highlights",
  "included",
  "notIncluded",
  "startDates",
  "meetingPoint",
  "locations",
  "landmarks",
];

// While creating or editing a tour, a guide can type a NEW category:
//   "category": "food"                                 -> an existing category (its slug)
//   "newCategory": { "ar": "تسوق", "en": "Shopping" }  -> created here (or reused if it exists)
exports.resolveCategory = catchAsync(async (req, res, next) => {
  const { newCategory } = req.body;
  if (newCategory === undefined) return next();

  if (typeof newCategory !== "object" || newCategory === null) {
    return next(new AppError("newCategory needs an ar and an en name", 400));
  }

  const { category } = await Category.createOrGet(
    { name: { ar: newCategory.ar, en: newCategory.en } },
    req.user._id,
  );
  req.body.category = category.slug;
  delete req.body.newCategory;
  next();
});

// Whitelist: nobody can send bookingsCount, ratings, or (unless admin) status
exports.filterTourBody = (req, res, next) => {
  const allowed =
    req.user.role === "admin"
      ? [...GUIDE_FIELDS, "guides", "status"]
      : GUIDE_FIELDS;

  req.body = Object.fromEntries(
    Object.entries(req.body).filter(([key]) => allowed.includes(key)),
  );
  next();
};

exports.setTourGuide = (req, res, next) => {
  if (req.user.role === "guide") {
    req.body.guides = [req.user.id];
    req.body.status = "pending"; // an admin must approve it
  }
  next();
};

exports.checkGuideTourSchedule = catchAsync(async (req, res, next) => {
  if (req.user.role !== "guide") return next();

  const otherTours = await Tour.find({
    guides: req.user._id,
    status: { $in: ["pending", "approved"] },
  }).select("name startDates duration durationUnit");
  const conflict = findScheduleConflict(req.body, otherTours);

  if (conflict) {
    return next(new AppError(scheduleConflictMessage(conflict), 409));
  }
  next();
});

exports.restrictToOwner = catchAsync(async (req, res, next) => {
  const tour = await Tour.findById(req.params.id);
  if (!tour) return next(new AppError("No tour found with that ID", 404));

  if (!tour.isOwnedBy(req.user)) {
    return next(new AppError("You can only manage your own tours", 403));
  }
  next();
});

// PUBLIC: HOME + TOUR PAGE
const CARD_FIELDS =
  "name slug summary imageCover price priceDiscount duration durationUnit category city guides ratingsAverage ratingsQuantity bookingsCount startDates";

exports.getAllTours = catchAsync(async (req, res, next) => {
  const [tours, total] = await Promise.all([
    Tour.findPublic(req.query)
      .select(CARD_FIELDS)
      .populate("city", "name slug")
      .populate("guides", "name"),
    Tour.countPublic(req.query),
  ]);

  res.status(200).json({
    status: "success",
    results: tours.length,
    total,
    page: Number(req.query.page) || 1,
    data: { tours },
  });
});

exports.getTour = catchAsync(async (req, res, next) => {
  const tour = await Tour.findById(req.params.id)
    .populate("city", "name slug")
    .populate(
      "guides",
      "name photo guideProfile.bio guideProfile.languages guideProfile.yearsOfExperience",
    )
    .populate("reviews");
  if (!tour || !tour.isPublic()) {
    return next(new AppError("No tour found with that ID", 404));
  }

  res.status(200).json({ status: "success", data: { tour } });
});

// the guide dashboard: only the guide can see their own tours, in any status
exports.getMyTours = catchAsync(async (req, res, next) => {
  const tours = await Tour.find()
    .ownedBy(req.user)
    .select(`${CARD_FIELDS} status`)
    .sort("-createdAt")
    .populate("city", "name");

  res
    .status(200)
    .json({ status: "success", results: tours.length, data: { tours } });
});

// For the edit page: a guide can open their own tour in any status
exports.getMyTour = catchAsync(async (req, res, next) => {
  const tour = await Tour.findById(req.params.id)
    .select("+guideInvitations")
    .populate("city", "name slug")
    .populate(
      "guides",
      "name photo guideProfile.bio guideProfile.languages guideProfile.yearsOfExperience",
    );

  if (!tour || !tour.isOwnedBy(req.user)) {
    return next(new AppError("No tour found with that ID", 404));
  }

  res.status(200).json({ status: "success", data: { tour } });
});

exports.getMyGuideInvitations = catchAsync(async (req, res) => {
  const tours = await Tour.find({
    guideInvitations: {
      $elemMatch: { guide: req.user._id, status: "pending" },
    },
  })
    .select("name summary imageCover city +guideInvitations")
    .populate("city", "name slug");

  const pendingInvitations = tours.flatMap((tour) =>
    tour.guideInvitations
      .filter(
        (invitation) =>
          String(invitation.guide) === String(req.user._id) &&
          invitation.status === "pending",
      )
      .map((invitation) => ({ tour, invitation })),
  );
  const inviterIds = [
    ...new Set(
      pendingInvitations.map(({ invitation }) => String(invitation.invitedBy)),
    ),
  ];
  const inviters = await User.find({ _id: { $in: inviterIds } }).select(
    "name photo",
  );
  const invitersById = new Map(
    inviters.map((inviter) => [String(inviter._id), inviter]),
  );

  const invitations = pendingInvitations.map(({ tour, invitation }) => {
    const inviter = invitersById.get(String(invitation.invitedBy));
    return {
      id: invitation._id,
      invitedAt: invitation.invitedAt,
      invitedBy: {
        id: inviter?._id || invitation.invitedBy,
        name: inviter?.name || null,
        photo: inviter?.photo || null,
      },
      tour: {
        id: tour._id,
        name: tour.name,
        summary: tour.summary,
        imageCover: tour.imageCover,
        city: tour.city,
      },
    };
  });

  res.status(200).json({
    status: "success",
    results: invitations.length,
    data: { invitations },
  });
});

exports.getInvitableGuides = catchAsync(async (req, res, next) => {
  const tour = await Tour.findById(req.params.id).select(
    "guides +guideInvitations",
  );
  if (!tour) return next(new AppError("No tour found with that ID", 404));
  if (!tour.isOwnedBy(req.user)) {
    return next(
      new AppError("You can only invite guides to your own tours", 403),
    );
  }

  const alreadyInvited = tour.guideInvitations
    .filter((invitation) => invitation.status === "pending")
    .map((invitation) => invitation.guide);
  const excludedGuideIds = [...tour.guides, ...alreadyInvited];
  const guides = await User.find({
    role: "guide",
    "guideProfile.status": "approved",
    _id: { $nin: excludedGuideIds },
  })
    .select(
      "name photo guideProfile.bio guideProfile.languages guideProfile.yearsOfExperience",
    )
    .sort("name");

  res.status(200).json({
    status: "success",
    results: guides.length,
    data: { guides },
  });
});

exports.inviteGuide = catchAsync(async (req, res, next) => {
  const { guideId } = req.body;
  if (!mongoose.Types.ObjectId.isValid(guideId)) {
    return next(new AppError("Please provide a valid guide ID", 400));
  }

  const tour = await Tour.findById(req.params.id).select("+guideInvitations");
  if (!tour) return next(new AppError("No tour found with that ID", 404));
  if (!tour.isOwnedBy(req.user)) {
    return next(
      new AppError("You can only invite guides to your own tours", 403),
    );
  }
  if (tour.guides.some((guide) => String(guide) === String(guideId))) {
    return next(new AppError("This guide is already part of the tour", 409));
  }

  const guide = await User.findOne({
    _id: guideId,
    role: "guide",
    "guideProfile.status": "approved",
  });
  if (!guide) {
    return next(new AppError("No approved guide found with that ID", 404));
  }

  let invitation = tour.guideInvitations.find(
    (item) => String(item.guide) === String(guide._id),
  );
  if (invitation?.status === "pending") {
    return next(
      new AppError("This guide already has a pending invitation", 409),
    );
  }

  if (invitation) {
    invitation.status = "pending";
    invitation.invitedBy = req.user._id;
    invitation.invitedAt = new Date();
    invitation.respondedAt = undefined;
  } else {
    tour.guideInvitations.push({
      guide: guide._id,
      invitedBy: req.user._id,
    });
    invitation = tour.guideInvitations[tour.guideInvitations.length - 1];
  }

  await tour.save();
  await Notifications.notify(
    guide._id,
    "guide_invitation",
    { name: req.user.name, tour: tour.name },
    { tour: tour._id, invitation: invitation._id },
  );
  res.status(201).json({
    status: "success",
    data: {
      invitation: {
        id: invitation._id,
        guide: guide._id,
        status: invitation.status,
      },
    },
  });
});

exports.respondToGuideInvitation = catchAsync(async (req, res, next) => {
  const { decision } = req.body;
  if (!["accept", "reject"].includes(decision)) {
    return next(new AppError("Decision must be accept or reject", 400));
  }

  const tour = await Tour.findById(req.params.id).select("+guideInvitations");
  if (!tour) return next(new AppError("No tour found with that ID", 404));

  const invitation = tour.guideInvitations.find(
    (item) =>
      String(item.guide) === String(req.user._id) &&
      String(item._id) === String(req.params.invitationId),
  );
  if (!invitation) {
    return next(
      new AppError("No invitation found for this guide and tour", 404),
    );
  }
  if (invitation.status !== "pending") {
    return next(new AppError("This invitation has already been answered", 409));
  }

  if (decision === "accept") {
    const otherTours = await Tour.find({
      _id: { $ne: tour._id },
      guides: req.user._id,
      status: { $in: ["pending", "approved"] },
    }).select("name startDates duration durationUnit");
    const conflict = findScheduleConflict(tour, otherTours);

    if (conflict) {
      return next(new AppError(scheduleConflictMessage(conflict), 409));
    }
  }

  invitation.status = decision === "accept" ? "accepted" : "rejected";
  invitation.respondedAt = new Date();
  if (
    decision === "accept" &&
    !tour.guides.some((guide) => String(guide) === String(req.user._id))
  ) {
    tour.guides.push(req.user._id);
  }
  await tour.save();

  await Notifications.notify(
    invitation.invitedBy,
    decision === "accept"
      ? "guide_invitation_accepted"
      : "guide_invitation_rejected",
    { name: req.user.name, tour: tour.name },
    { tour: tour._id },
  );

  res.status(200).json({
    status: "success",
    data: { invitation: { id: invitation._id, status: invitation.status } },
  });
});

// ADMIN: every tour in any status (?status= ?city= ?category= ?guide= ?search=)
exports.getAdminTours = catchAsync(async (req, res, next) => {
  // Express 5 ignores writes to req.query, so the status routes use req.tourStatus
  const params = { ...req.query };
  if (req.tourStatus) params.status = req.tourStatus;
  const filter = Tour.buildAdminFilter(params);

  const [tours, total] = await Promise.all([
    Tour.find(filter)
      .sortBy(req.query.sort || "newest")
      .paginate(req.query.page, req.query.limit)
      .select(`${CARD_FIELDS} status createdAt`)
      .populate("city", "name slug")
      .populate("guides", "name email photo"),
    Tour.countDocuments(filter),
  ]);

  res.status(200).json({
    status: "success",
    results: tours.length,
    total,
    page: Number(req.query.page) || 1,
    data: { tours },
  });
});

exports.getTourStats = catchAsync(async (req, res, next) => {
  const stats = await Tour.statsForGuide(req.user);
  res.status(200).json({ status: "success", data: { stats } });
});

exports.getMonthlyPlan = catchAsync(async (req, res, next) => {
  const year = Number(req.params.year);
  if (!Number.isInteger(year)) {
    return next(new AppError("Please provide a valid year", 400));
  }

  const plan = await Tour.monthlyPlan(req.user, year);
  res.status(200).json({ status: "success", data: { plan } });
});

// NEAR ME (optional)
const parseLatLng = (latlng) => {
  const [lat, lng] = (latlng || "").split(",").map(Number);
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
};

exports.getToursWithin = catchAsync(async (req, res, next) => {
  const { distance, latlng, unit } = req.params;
  const point = parseLatLng(latlng);
  if (!point) {
    return next(
      new AppError("Please provide latitude and longitude as lat,lng", 400),
    );
  }

  const radius = unit === "mi" ? distance / 3963.2 : distance / 6378.1;
  const tours = await Tour.within(point.lat, point.lng, radius).select(
    CARD_FIELDS,
  );

  res
    .status(200)
    .json({ status: "success", results: tours.length, data: { tours } });
});

exports.getDistances = catchAsync(async (req, res, next) => {
  const { latlng, unit } = req.params;
  const point = parseLatLng(latlng);
  if (!point) {
    return next(
      new AppError("Please provide latitude and longitude as lat,lng", 400),
    );
  }

  const multiplier = unit === "mi" ? 0.000621371 : 0.001;
  const distances = await Tour.distancesFrom(point.lat, point.lng, multiplier);

  res.status(200).json({ status: "success", data: { distances } });
});

exports.createTour = factory.createOne(Tour, "tour");
exports.updateTour = factory.updateOne(Tour, "tour");
exports.deleteTour = factory.deleteOne(Tour);
