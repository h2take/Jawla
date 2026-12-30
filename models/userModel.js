const crypto = require("crypto");
const mongoose = require("mongoose");
const validator = require("validator");
const bcrypt = require("bcryptjs");
const Notification = require("./notificationModel");
const GUIDE_PROFILE_FIELDS = [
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
const documentMetadataSchema = new mongoose.Schema(
  {
    filename: { type: String, required: true, trim: true, maxlength: 255 },
    size: { type: Number, required: true, min: 0 },
  },
  { _id: false },
);
// A 6-digit code has only 1,000,000 possibilities, so a plain hash could be
// reversed in seconds. Mixing in the server secret (HMAC) prevents that.
const hashCode = (code) =>
  crypto
    .createHmac("sha256", process.env.JWT_SECRET)
    .update(code)
    .digest("hex");
const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "Please tell us your name!"],
      trim: true,
    },
    email: {
      type: String,
      required: [true, "Please provide your email"],
      unique: true,
      lowercase: true,
      trim: true,
      validate: [validator.isEmail, "Please provide a valid email"],
    },
    photo: { type: String, default: "default.jpg" },
    role: {
      type: String,
      enum: ["user", "guide", "admin"],
      default: "user",
    },
    password: {
      type: String,
      required: [true, "Please provide a password"],
      minlength: [8, "Password must be at least 8 characters"],
      select: false,
    },
    passwordConfirm: {
      type: String,
      required: [true, "Please confirm your password"],
      validate: {
        // only works on CREATE and SAVE
        validator: function (el) {
          return el === this.password;
        },
        message: "Passwords are not the same!",
      },
    },
    passwordChangedAt: Date,
    passwordResetToken: { type: String, select: false },
    passwordResetExpires: { type: Date, select: false },
    passwordResetAttempts: { type: Number, default: 0, select: false },
    active: { type: Boolean, default: true, select: false },

    guideProfile: {
      bio: { ar: String, en: String },
      languages: [String],
      phone: String,
      yearsOfExperience: { type: Number, min: 0 },
      dateOfBirth: Date,
      cityOfResidence: { type: String, trim: true },
      previousExperience: { type: String, trim: true },
      geographicalKnowledge: { type: String, trim: true },
      specializations: [{ type: String, trim: true }],
      availability: { type: String, trim: true },
      personalIntroduction: { type: String, trim: true },
      motivation: { type: String, trim: true },
      supportingDocuments: {
        cv: documentMetadataSchema,
        certificates: [documentMetadataSchema],
        otherDocuments: [documentMetadataSchema],
      },
      status: {
        type: String,
        enum: ["none", "pending", "approved", "rejected"],
        default: "none",
      },
    },
  },
  {
    timestamps: true,
    toJSON: { virtuals: true },
    toObject: { virtuals: true },
  },
);

//    MIDDLEWARE
userSchema.pre("save", async function () {
  if (!this.isModified("password")) return;
  this.password = await bcrypt.hash(this.password, 12);
  this.passwordConfirm = undefined; // don't store it
});

userSchema.pre("save", function () {
  if (!this.isModified("password") || this.isNew) return;
  this.passwordChangedAt = Date.now() - 1000; // token is issued after this
});

// hide deactivated users from every find query
userSchema.pre(/^find/, function () {
  if (this._includeInactiveAccounts) return;
  this.find({ active: { $ne: false } });
});

// count queries need the same filter, or deactivated users inflate the total
userSchema.pre("countDocuments", function () {
  if (this._includeInactiveAccounts) return;
  this.where({ active: { $ne: false } });
});

userSchema.query.includeInactiveAccounts = function () {
  this._includeInactiveAccounts = true;
  return this;
};

//    INSTANCE METHODS
userSchema.methods.correctPassword = async function (candidate, userPassword) {
  return bcrypt.compare(candidate, userPassword);
};

userSchema.methods.changedPasswordAfter = function (JWTTimestamp) {
  if (this.passwordChangedAt) {
    const changedAt = parseInt(this.passwordChangedAt.getTime() / 1000, 10);
    return JWTTimestamp < changedAt;
  }
  return false;
};

userSchema.methods.createPasswordResetCode = function () {
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
  this.passwordResetToken = hashCode(code); // only the hash is stored
  this.passwordResetExpires = Date.now() + 10 * 60 * 1000; // 10 minutes
  this.passwordResetAttempts = 0; // a new code starts with a fresh count
  return code;
};

userSchema.methods.correctResetCode = function (code) {
  return this.passwordResetToken === hashCode(code);
};

// ---- Guide application flow ----
userSchema.methods.updateGuideProfile = function (data) {
  GUIDE_PROFILE_FIELDS.forEach((key) => {
    if (data[key] !== undefined) this.set(`guideProfile.${key}`, data[key]);
  });
  return this.save({ validateModifiedOnly: true });
};

userSchema.methods.submitGuideApplication = async function (data) {
  GUIDE_PROFILE_FIELDS.forEach((key) => {
    if (data[key] !== undefined) this.set(`guideProfile.${key}`, data[key]);
  });
  this.guideProfile.status = "pending";
  await this.save({ validateModifiedOnly: true });
  await Notification.notifyAdmins(
    "admin_new_application",
    { name: this.name },
    { user: this._id },
  );
  return this;
};

userSchema.methods.approveGuide = async function () {
  this.role = "guide";
  this.guideProfile.status = "approved";
  await this.save({ validateModifiedOnly: true });
  await Notification.notify(this._id, "guide_application_approved");
  return this;
};

userSchema.methods.rejectGuide = async function () {
  this.guideProfile.status = "rejected";
  await this.save({ validateModifiedOnly: true });
  await Notification.notify(this._id, "guide_application_rejected");
  return this;
};

//    STATICS
userSchema.statics.pendingGuides = function () {
  return this.find({ "guideProfile.status": "pending" }).sort("updatedAt");
};

// aggregate() skips the "hide inactive users" hook, so filter here
userSchema.statics.countsByRole = async function () {
  const rows = await this.aggregate([
    { $match: { active: { $ne: false } } },
    { $group: { _id: "$role", count: { $sum: 1 } } },
  ]);
  const counts = { user: 0, guide: 0, admin: 0 };
  rows.forEach((r) => {
    counts[r._id] = r.count;
  });
  return { ...counts, total: counts.user + counts.guide + counts.admin };
};

userSchema.statics.pendingGuidesCount = function () {
  return this.countDocuments({
    "guideProfile.status": "pending",
    active: { $ne: false },
  });
};

module.exports = mongoose.model("User", userSchema);
