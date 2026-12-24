const multer = require("multer");
const sharp = require("sharp");
const Tour = require("./../models/tourModel");
const catchAsync = require("./../utils/catchAsync");
const AppError = require("./../utils/appError");
const factory = require("./handlerFactory");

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
];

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
      .populate(
        "guides",
        "name"),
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

// ADMIN: every tour in any status (?status= ?city= ?category= ?guide= ?search=)
exports.getAdminTours = catchAsync(async (req, res, next) => {
  const filter = Tour.buildAdminFilter(req.query);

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