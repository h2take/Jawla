class APIFeatures {
  constructor(query, queryString) {
    this.query = query;
    this.queryString = queryString;
  }
  filter() {
    const filter = {};
    const excluded = ["page", "sort", "limit", "fields"];
    const operators = ["gte", "gt", "lte", "lt"];

    for (const [key, value] of Object.entries(this.queryString)) {
      if (excluded.includes(key) || key.startsWith("$")) continue;

      if (typeof value === "string") {
        filter[key] = value; // ?rating=5
      } else if (value && typeof value === "object" && !Array.isArray(value)) {
        // ?rating[gte]=4  ->  { rating: { $gte: "4" } }
        const ops = {};
        for (const [op, v] of Object.entries(value)) {
          if (operators.includes(op) && typeof v === "string")
            ops[`$${op}`] = v;
        }
        if (Object.keys(ops).length) filter[key] = ops;
      }
    }

    this.query = this.query.find(filter);
    return this;
  }
  //Sorting
  sort() {
    if (typeof this.queryString.sort === "string") {
      const sortBy = this.queryString.sort
        .split(",")
        .filter((f) => !f.includes("password"))
        .join(" ");
      this.query = this.query.sort(sortBy || "-createdAt");
    } else {
      this.query = this.query.sort("-createdAt");
    }
    return this;
  }

  limitFields() {
    if (typeof this.queryString.fields === "string") {
      const fields = this.queryString.fields
        .split(",")
        .filter((f) => !f.startsWith("+") && !f.includes("password"))
        .join(" ");
      this.query = this.query.select(fields || "-__v");
    } else {
      this.query = this.query.select("-__v");
    }
    return this;
  }

  paginate() {
    const page = Math.max(Number(this.queryString.page) || 1, 1);
    const limit = Math.min(
      Math.max(Number(this.queryString.limit) || 20, 1),
      50,
    );
    const skip = (page - 1) * limit;
    this.query = this.query.skip(skip).limit(limit);
    return this;
  }
}
module.exports = APIFeatures;
