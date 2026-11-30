import express from "express";
import { addSkill, getSkills } from "../controllers/skill.controller.js";
import { protect, restrictTo } from "../middleware/auth.middleware.js";
import { validateSkill } from "../validators/skill.validator.js";

const router = express.Router();

router.use(protect);
router.get("/", getSkills);
router.post("/", restrictTo("admin", "coordinator"), validateSkill, addSkill);

export default router;
