const express = require("express");
const router = express.Router();
const adminController = require("../controllers/adminController");
const { verifyToken, verifyAdmin } = require("../middleware/auth");

// Restrict every sales-summary request to authenticated administrators.
router.get(
  "/dashboard/salesOrderSummary",
  verifyToken,
  verifyAdmin,
  adminController.getSalesOrderSummary
);

module.exports = router;
