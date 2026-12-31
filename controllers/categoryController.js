const Category = require("../models/categoryModel");
const Tour = require("../models/tourModel");
const catchAsync = require("../utils/catchAsync");
const AppError = require("../utils/appError");
const factory = require("./handlerFactory");

// Public: the app's "Tour type" chips and the guide's create-tour form
exports.getAllCategories = catchAsync(async (req, res, next) => {
  const categories = await Category.find()
    .sort("order name.en")
    .populate("tourCount");

  res.status(200).json({
    status: "success",
    results: categories.length,
    data: { categories },
  });
});

exports.getCategory = factory.getOne(Category, "category");

exports.createCategory = catchAsync(async (req, res) => {
  const { category, created } = await Category.createOrGet(
    req.body,
    req.user._id,
  );
  res
    .status(created ? 201 : 200)
    .json({ status: "success", data: { category } });
});

exports.getAdminCategories = catchAsync(async (req, res) => {
  const categories = await Category.find()
    .select("+createdBy")
    .sort("order name.en")
    .populate("createdBy", "name")
    .populate("tourCount");

  res.status(200).json({
    status: "success",
    results: categories.length,
    data: { categories },
  });
});

// Admin: only these fields can be sent (the slug can never be changed)
exports.filterCategoryBody = (req, res, next) => {
  req.body = Object.fromEntries(
    Object.entries(req.body).filter(([key]) =>
      ["name", "icon", "order"].includes(key),
    ),
  );
  next();
};

// don't let an admin delete a category that still has tours (any status)
exports.preventDeleteIfInUse = catchAsync(async (req, res, next) => {
  const category = await Category.findById(req.params.id).select("slug");
  if (!category)
    return next(new AppError("No category found with that ID", 404));

  if (await Tour.exists({ category: category.slug })) {
    return next(
      new AppError(
        "This category still has tours. Move or delete them first.",
        400,
      ),
    );
  }
  next();
});

exports.createCategory = factory.createOne(Category, "category");
exports.updateCategory = factory.updateOne(Category, "category");
exports.deleteCategory = factory.deleteOne(Category);
