const catchAsync = require("../utils/catchAsync");
const AppError = require("../utils/appError");
const APIFeatures = require("../utils/apiFeatures");

// delete sends no body, so it needs no name
exports.deleteOne = (Model) =>
  catchAsync(async (req, res, next) => {
    const doc = await Model.findByIdAndDelete(req.params.id);
    if (!doc) {
      return next(new AppError("No document found with that ID", 404));
    }
    res.status(204).json({ status: "success", data: null });
  });

// name = the key in the response, e.g. "tour" -> data: { tour: ... }
exports.updateOne = (Model, name) =>
  catchAsync(async (req, res, next) => {
    const doc = await Model.findByIdAndUpdate(req.params.id, req.body, {
      new: true,
      runValidators: true,
    });
    if (!doc) {
      return next(new AppError("No document found with that ID", 404));
    }
    res.status(200).json({ status: "success", data: { [name]: doc } });
  });

exports.createOne = (Model, name) =>
  catchAsync(async (req, res, next) => {
    const doc = await Model.create(req.body);
    res.status(201).json({ status: "success", data: { [name]: doc } });
  });

exports.getOne = (Model, name, popOptions) =>
  catchAsync(async (req, res, next) => {
    let query = Model.findById(req.params.id);
    if (popOptions) query = query.populate(popOptions);
    const doc = await query;
    if (!doc) {
      return next(new AppError("No document found with that ID", 404));
    }
    res.status(200).json({ status: "success", data: { [name]: doc } });
  });

// name is the plural, e.g. "reviews"
exports.getAll = (Model, name) =>
  catchAsync(async (req, res, next) => {
    // allows the nested route GET /tours/:tourId/reviews
    let filter = {};
    if (req.params.tourId) filter = { tour: req.params.tourId };

    const features = new APIFeatures(Model.find(filter), req.query).filter();

    // count BEFORE sort/limit/paginate, so total = every match, not just this page
    const total = await Model.countDocuments(features.query.getFilter());

    features.sort().limitFields().paginate();
    const docs = await features.query;

    res.status(200).json({
      status: "success",
      results: docs.length,
      total,
      page: Number(req.query.page) || 1,
      data: { [name]: docs },
    });
  });
