export const validateSkill = (req, res, next) => {
  const { name } = req.body;

  if (typeof name !== "string" || !name.trim()) {
    return res.status(400).json({
      success: false,
      message: "Skill name is required",
    });
  }

  if (name.trim().length > 80) {
    return res.status(400).json({
      success: false,
      message: "Skill name cannot exceed 80 characters",
    });
  }

  req.body.name = name.trim();
  next();
};
