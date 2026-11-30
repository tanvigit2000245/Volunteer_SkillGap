import { createSkill, getAllSkills } from "../services/skill.service.js";

export const getSkills = async (_req, res) => {
  try {
    const skills = await getAllSkills();
    return res.status(200).json({
      success: true,
      message: "Skills retrieved successfully",
      data: skills,
    });
  } catch (error) {
    console.error("Get skills error:", error.message);
    return res.status(500).json({
      success: false,
      message: "Failed to retrieve skills",
    });
  }
};

export const addSkill = async (req, res) => {
  try {
    const skill = await createSkill(req.body.name);
    return res.status(201).json({
      success: true,
      message: "Skill added successfully",
      data: skill,
    });
  } catch (error) {
    console.error("Add skill error:", error.message);
    return res.status(error.name === "ValidationError" ? 400 : 500).json({
      success: false,
      message: error.message || "Failed to add skill",
    });
  }
};
