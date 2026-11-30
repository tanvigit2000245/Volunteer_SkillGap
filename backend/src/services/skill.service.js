import Location from "../models/Location.js";
import Skill from "../models/Skill.js";
import Volunteer from "../models/Volunteer.js";

export const getAllSkills = async () => {
  const [catalogSkills, volunteerSkillNames, volunteerSkills, locationSkills] =
    await Promise.all([
      Skill.find().select("name").lean(),
      Volunteer.distinct("skills.skillName"),
      Volunteer.distinct("skills.skill"),
      Location.distinct("requirements.requiredSkill"),
    ]);

  const namesByNormalizedName = new Map();
  for (const name of [
    ...catalogSkills.map((skill) => skill.name),
    ...volunteerSkillNames,
    ...volunteerSkills,
    ...locationSkills,
  ]) {
    if (typeof name !== "string" || !name.trim()) continue;
    const trimmedName = name.trim();
    const normalizedName = trimmedName.toLowerCase();
    if (!namesByNormalizedName.has(normalizedName)) {
      namesByNormalizedName.set(normalizedName, trimmedName);
    }
  }

  return [...namesByNormalizedName.values()].sort((a, b) => a.localeCompare(b));
};

export const createSkill = async (name) => {
  const trimmedName = name.trim();
  const normalizedName = trimmedName.toLowerCase();
  const existingSkill = await Skill.findOne({ normalizedName }).select("name").lean();
  if (existingSkill) return existingSkill;

  try {
    const skill = await Skill.create({ name: trimmedName, normalizedName });
    return { name: skill.name };
  } catch (error) {
    if (error.code !== 11000) throw error;
    const duplicateSkill = await Skill.findOne({ normalizedName }).select("name").lean();
    if (duplicateSkill) return duplicateSkill;
    throw error;
  }
};
