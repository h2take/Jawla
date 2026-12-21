const multer = require("multer");
const sharp = require("sharp");
const City = require("../models/cityModel");
const Tour = require("../models/tourModel");
const catchAsync = require("../utils/catchAsync");
const AppError = require("../utils/appError");
const factory = require("./handlerFactory");

//    Cover image upload
const upload = multer({
  storage: multer.memoryStorage(),
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith("image")) cb(null, true);
    else
      cb(new AppError("Not an image! Please upload only images.", 400), false);
  },
});

exports.uploadCityImage = upload.single("coverImage");

exports.resizeCityImage = catchAsync(async (req, res, next) => {
  if (!req.file) return next(new AppError("Please upload a cover image", 400));

  const filename = `city-${req.params.id}-${Date.now()}.jpeg`;
  await sharp(req.file.buffer)
    .resize(1200, 800)
    .toFormat("jpeg")
    .jpeg({ quality: 90 })
    .toFile(`public/img/cities/${filename}`);

  req.body = { coverImage: filename }; // only the image field
  next();
});

//    Public
exports.getAllCities = catchAsync(async (req, res, next) => {
  //populate the tourCount virtual field for each city
  const cities = await City.find().sort("name.en").populate("tourCount");

  res
    .status(200)
    .json({ status: "success", results: cities.length, data: { cities } });
});

exports.getCity = catchAsync(async (req, res, next) => {
  const city = await City.findById(req.params.id).populate("tourCount");
  if (!city) return next(new AppError("No city found with that ID", 404));

  res.status(200).json({ status: "success", data: { city } });
});

//    Admin
// don't let an admin delete a city that still has tours
exports.preventDeleteIfHasTours = catchAsync(async (req, res, next) => {
  if (await Tour.exists({ city: req.params.id })) {
    return next(
      new AppError(
        "This city still has tours. Move or delete them first.",
        400,
      ),
    );
  }
  next();
});

exports.createCity = factory.createOne(City, "city");
exports.updateCity = factory.updateOne(City, "city");
exports.deleteCity = factory.deleteOne(City);
