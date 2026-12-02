const adminModel = require("../models/adminModel");

// Return the function's report and translate PostgreSQL input validation into a client error.
const getSalesOrderSummary = async (req, res) => {
  try {
    const report = await adminModel.getSalesOrderSummary(req.query);
    res.json({ success: true, ...report });
  } catch (err) {
    if (["22007", "22008", "22023"].includes(err.code)) {
      return res.status(400).json({ success: false, message: err.message });
    }

    console.error(err);
    res.status(500).json({ success: false, message: "Unable to load sales order summary." });
  }
};

module.exports = { getSalesOrderSummary };
