const { query } = require("../config/database");

// Pass raw filter values through to PostgreSQL, where filtering and aggregation are performed.
const getSalesOrderSummary = async ({
  startDate,
  endDate,
  productType,
  gender,
  status,
  sortBy,
}) => {
  const result = await query(
    `SELECT public.get_sale_order_summary(
       $1::text, $2::text, $3::text, $4::text, $5::text, $6::text
     ) AS report`,
    [
      startDate || null,
      endDate || null,
      productType || null,
      gender || null,
      status || null,
      sortBy || null,
    ]
  );
  return result.rows[0].report;
};

module.exports = { getSalesOrderSummary };
