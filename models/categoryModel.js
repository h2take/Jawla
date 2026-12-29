const mongoose = require("mongoose");
const slugify = require("slugify");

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

module.exports = mongoose.model("Category", categorySchema);
