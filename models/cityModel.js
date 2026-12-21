const mongoose = require("mongoose");
const slugify = require("slugify");

const citySchema = new mongoose.Schema(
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
    slug: { type: String, unique: true },
    coverImage: String,
    description: { ar: String, en: String },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  },
);

// number of APPROVED tours, for the city card
citySchema.virtual("tourCount", {
  ref: "Tour",
  localField: "_id",
  foreignField: "city",
  count: true,
  match: { status: "approved" },
});

// slug from the English name
citySchema.pre("save", function () {
  if (this.isModified("name")) {
    this.slug = slugify(this.name.en, { lower: true });
  }
});

// Update slug when the English name is updated
citySchema.pre("findOneAndUpdate", function () {
  const update = this.getUpdate() || {};
  const en =
    update.name?.en ??
    update["name.en"] ??
    update.$set?.name?.en ??
    update.$set?.["name.en"];
  if (en) this.set({ slug: slugify(en, { lower: true }) });
});

module.exports = mongoose.model("City", citySchema);
