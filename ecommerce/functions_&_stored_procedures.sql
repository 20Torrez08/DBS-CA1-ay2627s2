-- Sales Order Summary dashboard function.
-- Run after CreateDbTable.sql; this script does not change any table definitions.
CREATE OR REPLACE FUNCTION public.get_sale_order_summary(
    p_start_date TEXT DEFAULT NULL,
    p_end_date TEXT DEFAULT NULL,
    p_product_type TEXT DEFAULT NULL,
    p_gender TEXT DEFAULT NULL,
    p_status TEXT DEFAULT NULL,
    p_sort_by TEXT DEFAULT 'order_date_desc'
)
RETURNS JSONB
LANGUAGE plpgsql
AS $function$
DECLARE
    v_start_date DATE;
    v_end_date DATE;
    v_product_type TEXT := NULLIF(BTRIM(p_product_type), '');
    v_gender TEXT := UPPER(NULLIF(BTRIM(p_gender), ''));
    v_status TEXT := UPPER(NULLIF(BTRIM(p_status), ''));
    v_sort_by TEXT := LOWER(COALESCE(NULLIF(BTRIM(p_sort_by), ''), 'order_date_desc'));
BEGIN
    -- Reject invalid filter and sort values explicitly instead of returning misleading data.
    IF NULLIF(BTRIM(p_start_date), '') IS NOT NULL THEN
        IF BTRIM(p_start_date) !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
            RAISE EXCEPTION 'Start date must be a valid date in YYYY-MM-DD format.'
                USING ERRCODE = '22023';
        END IF;

        BEGIN
            v_start_date := BTRIM(p_start_date)::DATE;
        EXCEPTION
            WHEN invalid_datetime_format OR datetime_field_overflow OR invalid_text_representation THEN
                RAISE EXCEPTION 'Start date must be a valid date in YYYY-MM-DD format.'
                    USING ERRCODE = '22023';
        END;
    END IF;

    IF NULLIF(BTRIM(p_end_date), '') IS NOT NULL THEN
        IF BTRIM(p_end_date) !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
            RAISE EXCEPTION 'End date must be a valid date in YYYY-MM-DD format.'
                USING ERRCODE = '22023';
        END IF;

        BEGIN
            v_end_date := BTRIM(p_end_date)::DATE;
        EXCEPTION
            WHEN invalid_datetime_format OR datetime_field_overflow OR invalid_text_representation THEN
                RAISE EXCEPTION 'End date must be a valid date in YYYY-MM-DD format.'
                    USING ERRCODE = '22023';
        END;
    END IF;

    IF v_start_date IS NOT NULL AND v_end_date IS NOT NULL AND v_start_date > v_end_date THEN
        RAISE EXCEPTION 'Start date cannot be after end date.'
            USING ERRCODE = '22023';
    END IF;

    IF v_gender IS NOT NULL AND v_gender NOT IN ('M', 'F') THEN
        RAISE EXCEPTION 'Gender must be M or F.'
            USING ERRCODE = '22023';
    END IF;

    IF v_status IS NOT NULL AND v_status NOT IN ('COMPLETED', 'PACKING', 'CANCELLED') THEN
        RAISE EXCEPTION 'Order status is not supported.'
            USING ERRCODE = '22023';
    END IF;

    IF v_sort_by NOT IN (
        'order_date_desc',
        'order_date_asc',
        'total_amount_desc',
        'total_amount_asc',
        'quantity_desc',
        'customer_name',
        'status'
    ) THEN
        RAISE EXCEPTION 'Sort option is not supported.'
            USING ERRCODE = '22023';
    END IF;

    -- Apply all filters to detail lines before building the order-level dashboard metrics.
    RETURN (
        WITH filtered_lines AS (
            SELECT
                so.id AS order_id,
                so.order_datetime,
                so.status,
                soi.id AS order_item_id,
                soi.quantity,
                p.unit_price,
                soi.quantity * p.unit_price AS total_amount,
                p.name AS product_name,
                p.product_type,
                m.id AS member_id,
                m.username AS customer_name,
                m.gender,
                mr.name AS customer_role
            FROM public.sale_order AS so
            JOIN public.sale_order_item AS soi ON soi.sale_order_id = so.id
            JOIN public.product AS p ON p.id = soi.product_id
            LEFT JOIN public.member AS m ON m.id = so.member_id
            LEFT JOIN public.member_role AS mr ON mr.id = m.role
            WHERE (v_start_date IS NULL OR so.order_datetime >= v_start_date::timestamp)
              AND (v_end_date IS NULL OR so.order_datetime < (v_end_date + 1)::timestamp)
              AND (v_product_type IS NULL OR LOWER(p.product_type) = LOWER(v_product_type))
              AND (v_gender IS NULL OR UPPER(m.gender::text) = v_gender)
              AND (v_status IS NULL OR UPPER(so.status) = v_status)
        ),
        order_totals AS (
            SELECT
                order_id,
                member_id,
                status,
                SUM(total_amount) AS order_total
            FROM filtered_lines
            GROUP BY order_id, member_id, status
        ),
        summary AS (
            -- Count filtered orders/customers; revenue and average order value use completed orders only.
            SELECT
                COUNT(*) AS total_orders,
                COUNT(DISTINCT member_id) AS total_customers,
                COALESCE(SUM(order_total) FILTER (WHERE UPPER(status) = 'COMPLETED'), 0) AS total_revenue,
                COUNT(*) FILTER (WHERE UPPER(status) = 'COMPLETED') AS completed_orders
            FROM order_totals
        ),
        sorted_lines AS (
            SELECT
                lines.*,
                totals.order_total,
                ROW_NUMBER() OVER (
                    ORDER BY
                        CASE WHEN v_sort_by = 'order_date_desc' THEN lines.order_datetime END DESC NULLS LAST,
                        CASE WHEN v_sort_by = 'order_date_asc' THEN lines.order_datetime END ASC NULLS LAST,
                        CASE WHEN v_sort_by = 'total_amount_desc' THEN totals.order_total END DESC NULLS LAST,
                        CASE WHEN v_sort_by = 'total_amount_asc' THEN totals.order_total END ASC NULLS LAST,
                        CASE WHEN v_sort_by = 'quantity_desc' THEN lines.quantity END DESC NULLS LAST,
                        CASE WHEN v_sort_by = 'customer_name' THEN LOWER(lines.customer_name) END ASC NULLS LAST,
                        CASE WHEN v_sort_by = 'status' THEN lines.status END ASC NULLS LAST,
                        lines.order_datetime DESC,
                        lines.order_id DESC,
                        lines.order_item_id ASC
                ) AS sort_index
            FROM filtered_lines AS lines
            JOIN order_totals AS totals ON totals.order_id = lines.order_id
        )
        SELECT JSONB_BUILD_OBJECT(
            'rows',
            COALESCE(
                (
                    SELECT JSONB_AGG(
                        JSONB_BUILD_OBJECT(
                            'orderId', order_id,
                            'orderDatetime', order_datetime,
                            'customerName', customer_name,
                            'customerRole', customer_role,
                            'gender', gender,
                            'productName', product_name,
                            'productType', product_type,
                            'quantity', quantity,
                            'unitPrice', unit_price,
                            'totalAmount', total_amount,
                            'orderTotal', order_total,
                            'status', status
                        )
                        ORDER BY sort_index
                    )
                    FROM sorted_lines
                ),
                '[]'::jsonb
            ),
            'summary',
            (
                SELECT JSONB_BUILD_OBJECT(
                    'totalOrders', total_orders,
                    'totalRevenue', total_revenue,
                    'totalCustomers', total_customers,
                    'avgOrderValue',
                        CASE
                            WHEN completed_orders = 0 THEN 0
                            ELSE ROUND(total_revenue / completed_orders, 2)
                        END
                )
                FROM summary
            )
        )
    );
END;
$function$;
