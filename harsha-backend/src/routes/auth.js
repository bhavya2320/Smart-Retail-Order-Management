const router = require("express").Router();
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const { z } = require("zod");
const { User } = require("../models");
const { requireAuth } = require("../middleware/auth");
const { asyncHandler } = require("../utils/helpers");

const authInput = z.object({ name: z.string().min(2).max(80).optional(), email: z.string().email(), password: z.string().min(8).max(128), shopName: z.string().min(2).max(100).optional() });
const hash = value => crypto.createHash("sha256").update(value).digest("hex");
function tokens(user) {
  const accessToken = jwt.sign({ sub: String(user._id), role: user.role }, process.env.JWT_ACCESS_SECRET, { expiresIn: process.env.ACCESS_TOKEN_TTL || "15m" });
  const refreshToken = jwt.sign({ sub: String(user._id), type: "refresh" }, process.env.JWT_REFRESH_SECRET, { expiresIn: process.env.REFRESH_TOKEN_TTL || "7d" });
  return { accessToken, refreshToken };
}
router.post("/register", asyncHandler(async (req, res) => {
  const input = authInput.parse(req.body);
  if (await User.exists({ email: input.email.toLowerCase() })) return res.status(409).json({ success: false, message: "Email already registered" });
  const user = await User.create({ name: input.name || input.email.split("@")[0], email: input.email, passwordHash: await bcrypt.hash(input.password, 12), shopName: input.shopName || "My Store", role: "owner" });
  const pair = tokens(user); user.refreshTokenHash = hash(pair.refreshToken); await user.save();
  res.status(201).json({ success: true, data: { user: { id: user._id, name: user.name, email: user.email, role: user.role, shopName: user.shopName }, ...pair } });
}));
router.post("/login", asyncHandler(async (req, res) => {
  const input = z.object({ email: z.string().email(), password: z.string().min(1) }).parse(req.body);
  const user = await User.findOne({ email: input.email.toLowerCase() }).select("+passwordHash +refreshTokenHash");
  if (!user || !user.isActive || !(await bcrypt.compare(input.password, user.passwordHash))) return res.status(401).json({ success: false, message: "Invalid email or password" });
  const pair = tokens(user); user.refreshTokenHash = hash(pair.refreshToken); await user.save();
  res.json({ success: true, data: { user: { id: user._id, name: user.name, email: user.email, role: user.role, shopName: user.shopName }, ...pair } });
}));
router.post("/refresh", asyncHandler(async (req, res) => {
  const refreshToken = req.body.refreshToken;
  if (!refreshToken) return res.status(400).json({ success: false, message: "refreshToken is required" });
  let payload; try { payload = jwt.verify(refreshToken, process.env.JWT_REFRESH_SECRET); } catch { return res.status(401).json({ success: false, message: "Invalid refresh token" }); }
  const user = await User.findById(payload.sub).select("+refreshTokenHash");
  if (!user || !user.refreshTokenHash || user.refreshTokenHash !== hash(refreshToken)) return res.status(401).json({ success: false, message: "Refresh token revoked or reused" });
  const pair = tokens(user); user.refreshTokenHash = hash(pair.refreshToken); await user.save();
  res.json({ success: true, data: pair });
}));
router.post("/logout", requireAuth, asyncHandler(async (req, res) => {
  await User.updateOne({ _id: req.user._id }, { $unset: { refreshTokenHash: 1 } });
  res.json({ success: true, message: "Logged out" });
}));
router.get("/me", requireAuth, (req, res) => res.json({ success: true, data: { id: req.user._id, name: req.user.name, email: req.user.email, role: req.user.role, shopName: req.user.shopName } }));
router.patch("/change-password", requireAuth, asyncHandler(async (req, res) => {
  const body = z.object({ currentPassword: z.string(), newPassword: z.string().min(8) }).parse(req.body);
  const user = await User.findById(req.user._id).select("+passwordHash");
  if (!(await bcrypt.compare(body.currentPassword, user.passwordHash))) return res.status(400).json({ success: false, message: "Current password is incorrect" });
  user.passwordHash = await bcrypt.hash(body.newPassword, 12); user.refreshTokenHash = undefined; await user.save();
  res.json({ success: true, message: "Password updated; please log in again" });
}));
module.exports = router;
