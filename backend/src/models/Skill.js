import mongoose, { Schema } from "mongoose";

const skillSchema = new Schema(
  {
    name: {
      type: String,
      required: [true, "Skill name is required"],
      trim: true,
      maxlength: [80, "Skill name cannot exceed 80 characters"],
    },
    normalizedName: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      lowercase: true,
    },
  },
  { timestamps: true }
);

const Skill = mongoose.models.Skill || mongoose.model("Skill", skillSchema);

export default Skill;
