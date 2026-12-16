import "dotenv/config";
import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import connectDB from "./src/config/db.js";
import authRoutes from "./src/routes/auth.routes.js";
import volunteerRoutes from "./src/routes/volunteer.routes.js";
import locationRoutes from "./src/routes/location.routes.js";
import plannerRoutes from "./src/routes/planner.routes.js";
import reportRoutes from "./src/routes/report.routes.js";
import skillRoutes from "./src/routes/skill.routes.js";
import { releaseExpiredAssignments } from "./src/services/location.service.js";

const app = express();

// Middleware
const allowedOrigins = [
  "http://localhost:5173",
  "http://localhost:5174",
  "http://localhost:5175",
  "http://localhost:3000",
  process.env.CLIENT_URL,
].filter(Boolean);

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes(origin) || origin.startsWith("http://localhost:")) {
        callback(null, true);
      } else {
        callback(null, true);
      }
    },
    credentials: true,
  })
);
app.use(express.json());
app.use(cookieParser());

// Health check
app.get("/", (_req, res) => res.json({ success: true, message: "API is running..." }));

// Routes
app.use("/api/auth", authRoutes);
app.use("/api/volunteer", volunteerRoutes);
app.use("/api/locations", locationRoutes);
app.use("/api/skills", skillRoutes);
app.use("/api/planner", plannerRoutes);
app.use("/api/reports", reportRoutes);


// 404 handler
app.use((_req, res) => res.status(404).json({ success: false, message: "Route not found" }));


const PORT = process.env.PORT || 8080;

const releaseIntervalMs = 60 * 1000;
let isReleasingExpiredAssignments = false;

const releaseExpiredAssignmentsSafely = async () => {
  if (isReleasingExpiredAssignments) return;

  isReleasingExpiredAssignments = true;
  try {
    await releaseExpiredAssignments();
  } catch (error) {
    console.error("Failed to release expired assignments:", error);
  } finally {
    isReleasingExpiredAssignments = false;
  }
};

connectDB().then(() => {
  void releaseExpiredAssignmentsSafely();
  setInterval(releaseExpiredAssignmentsSafely, releaseIntervalMs);
  app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
});