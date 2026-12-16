import test from "node:test";
import assert from "node:assert";
import {
  validateRegister,
  validateLogin,
} from "../src/validators/auth.validator.js";
import {
  validateVolunteerProfile,
} from "../src/validators/volunteer.validator.js";
import {
  validateLocation,
} from "../src/validators/location.validator.js";
import { validateSkill } from "../src/validators/skill.validator.js";

// Helper to simulate express req, res, next
const createMockReqRes = (body = {}, method = "POST") => {
  const req = { body, method };
  let statusResult = null;
  let jsonResult = null;
  let nextCalled = false;

  const res = {
    status(code) {
      statusResult = code;
      return this;
    },
    json(data) {
      jsonResult = data;
      return this;
    },
  };

  const next = () => {
    nextCalled = true;
  };

  return { req, res, next, getResponse: () => ({ status: statusResult, json: jsonResult, nextCalled }) };
};

const formatLocalDate = (date) => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

test("validateRegister: blocks missing required fields", () => {
  const { req, res, next, getResponse } = createMockReqRes({
    email: "test@example.com",
    fullName: "Test User",
    // password missing
    role: "volunteer",
  });

  validateRegister(req, res, next);
  const result = getResponse();
  assert.strictEqual(result.status, 400);
  assert.strictEqual(result.json.success, false);
  assert.strictEqual(result.nextCalled, false);
});

test("validateRegister: enforces minimum password length (>=8)", () => {
  const { req, res, next, getResponse } = createMockReqRes({
    email: "test@example.com",
    fullName: "Test User",
    password: "123",
    role: "volunteer",
  });

  validateRegister(req, res, next);
  const result = getResponse();
  assert.strictEqual(result.status, 400);
  assert.match(result.json.message, /Password must be at least 8 characters/);
  assert.strictEqual(result.nextCalled, false);
});

test("validateRegister: passes with valid payload", () => {
  const { req, res, next, getResponse } = createMockReqRes({
    email: "test@example.com",
    fullName: "Test User",
    password: "securePassword123",
    role: "volunteer",
  });

  validateRegister(req, res, next);
  const result = getResponse();
  assert.strictEqual(result.nextCalled, true);
  assert.strictEqual(result.status, null);
});

test("validateLogin: blocks when email or password is missing", () => {
  const { req, res, next, getResponse } = createMockReqRes({ email: "test@example.com" });
  validateLogin(req, res, next);
  const result = getResponse();
  assert.strictEqual(result.status, 400);
  assert.strictEqual(result.nextCalled, false);
});

test("validateVolunteerProfile: validates mobilityLevel enum", () => {
  const { req, res, next, getResponse } = createMockReqRes({
    mobilityLevel: "SuperHigh", // Invalid
  });

  validateVolunteerProfile(req, res, next);
  const result = getResponse();
  assert.strictEqual(result.status, 400);
  assert.match(result.json.message, /mobilityLevel must be one of/);
});

test("validateVolunteerProfile: passes with valid data", () => {
  const { req, res, next, getResponse } = createMockReqRes({
    mobilityLevel: "High",
    experienceYears: 2,
    skills: [{ skill: "First Aid", proficiency: 3 }],
    languages: [{ language: "English", fluency: "FLUENT" }],
  });

  validateVolunteerProfile(req, res, next);
  const result = getResponse();
  assert.strictEqual(result.nextCalled, true);
});

test("validateLocation: requires name, date, shiftStart, and shiftEnd on POST", () => {
  const { req, res, next, getResponse } = createMockReqRes({
    name: "Shelter A",
    // date missing
    shiftStart: "09:00",
    shiftEnd: "17:00",
  }, "POST");

  validateLocation(req, res, next);
  const result = getResponse();
  assert.strictEqual(result.status, 400);
  assert.strictEqual(result.nextCalled, false);
});

test("validateLocation: rejects fractional volunteer headcounts", () => {
  const today = formatLocalDate(new Date());
  const { req, res, next, getResponse } = createMockReqRes({
    name: "Shelter A",
    date: today,
    shiftStart: "09:00",
    shiftEnd: "17:00",
    requirements: [
      {
        task: "Teaching",
        requiredSkill: "Teaching",
        requiredCount: 1.5,
      },
    ],
  });

  validateLocation(req, res, next);
  const result = getResponse();
  assert.strictEqual(result.status, 400);
  assert.match(result.json.message, /whole-number requiredCount/);
  assert.strictEqual(result.nextCalled, false);
});

test("validateLocation: rejects an ending date before the starting date", () => {
  const today = new Date();
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const { req, res, next, getResponse } = createMockReqRes({
    name: "Shelter A",
    date: formatLocalDate(tomorrow),
    endDate: formatLocalDate(today),
    shiftStart: "09:00",
    shiftEnd: "17:00",
  });

  validateLocation(req, res, next);
  const result = getResponse();
  assert.equal(result.status, 400);
  assert.match(result.json.message, /ending date cannot be before/i);
  assert.equal(result.nextCalled, false);
});

test("validateLocation: rejects a past starting date when creating a location", () => {
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const pastDate = formatLocalDate(yesterday);
  const { req, res, next, getResponse } = createMockReqRes({
    name: "Past Shelter",
    date: pastDate,
    endDate: pastDate,
    shiftStart: "09:00",
    shiftEnd: "17:00",
  });

  validateLocation(req, res, next);

  const result = getResponse();
  assert.equal(result.status, 400);
  assert.match(result.json.message, /starting date cannot be in the past/i);
  assert.equal(result.nextCalled, false);
});

test("validateLocation: allows today's date when creating a location", () => {
  const today = formatLocalDate(new Date());
  const { req, res, next, getResponse } = createMockReqRes({
    name: "Today's Shelter",
    date: today,
    endDate: today,
    shiftStart: "09:00",
    shiftEnd: "17:00",
  });

  validateLocation(req, res, next);

  assert.equal(getResponse().nextCalled, true);
});

test("validateSkill: rejects a blank skill name", () => {
  const { req, res, next, getResponse } = createMockReqRes({ name: "  " });

  validateSkill(req, res, next);
  const result = getResponse();
  assert.strictEqual(result.status, 400);
  assert.strictEqual(result.json.success, false);
  assert.strictEqual(result.nextCalled, false);
});

test("validateSkill: trims a valid skill name", () => {
  const { req, res, next, getResponse } = createMockReqRes({ name: "  First Aid  " });

  validateSkill(req, res, next);
  assert.strictEqual(getResponse().nextCalled, true);
  assert.strictEqual(req.body.name, "First Aid");
});

