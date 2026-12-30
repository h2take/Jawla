const mongoose = require("mongoose");
const slugify = require("slugify");
const AppError = require("../utils/appError");
const categorySchema = new mongoose.Schema(
  {
    name: {
      ar: {
        type: String,
        required: [true, "Arabic name is required"],
        trim: true,
      },
      en: {
        type: String,
        required: [true, "English name is required"],
        trim: true,
      },
    },
    // the permanent key stored on every tour (tour.category): set once, never changed
    slug: {
      type: String,
      required: [true, "Could not build a slug from the English name"],
      unique: true,
    },
    icon: { type: String, trim: true }, // optional icon name for the app
    order: { type: Number, default: 0 }, // position in the app's list
    createdBy: { type: mongoose.Schema.ObjectId, ref: "User", select: false },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  },
);

// number of APPROVED tours in this category
categorySchema.virtual("tourCount", {
  ref: "Tour",
  localField: "slug",
  foreignField: "category",
  count: true,
  match: { status: "approved" },
});

// slug from the English name, only when the category is created
categorySchema.pre("validate", function () {
  if (this.isNew && !this.slug && this.name?.en) {
    this.slug = slugify(this.name.en, { lower: true, strict: true });
  }
});
categorySchema.statics.createOrGet = async function (data = {}, userId) {
  const { name, icon, order } = data;
  const ar = typeof name?.ar === "string" ? name.ar.trim() : "";
  const en = typeof name?.en === "string" ? name.en.trim() : "";
  if (!ar || !en)
    throw new AppError("A category needs an ar and an en name", 400);

  const slug = slugify(en, { lower: true, strict: true });
  if (!slug)
    throw new AppError("The English name needs letters or numbers", 400);

  const find = () => this.findOne({ $or: [{ slug }, { "name.ar": ar }] });
  const existing = await find();
  if (existing) return { category: existing, created: false };

  try {
    const category = await this.create({
      name: { ar, en },
      slug,
      icon,
      order,
      createdBy: userId,
    });
    return { category, created: true };
  } catch (err) {
    if (err.code !== 11000) throw err;
    return { category: await find(), created: false };
  }
};
module.exports = mongoose.model("Category", categorySchema);
