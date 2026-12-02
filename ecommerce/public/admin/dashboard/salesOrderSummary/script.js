// Keep the most recent response so the table and CSV export always represent the same result.
let currentRows = [];
let activeRequestController = null;
let requestSequence = 0;

// Initialize access checks, defaults, and form behavior once the dashboard is ready.
document.addEventListener("DOMContentLoaded", () => {
  const token = localStorage.getItem("token");
  const role = localStorage.getItem("role");
  if (!token || Number(role) !== 1) {
    window.location.href = "/auth/login";
    return;
  }

  document.getElementById("navUsername").textContent =
    localStorage.getItem("username") || "Admin";

  const today = new Date();
  const sixMonthsAgo = new Date();
  sixMonthsAgo.setMonth(today.getMonth() - 6);
  document.getElementById("endDate").value = formatDate(today);
  document.getElementById("startDate").value = formatDate(sixMonthsAgo);

  document.getElementById("filterForm").addEventListener("submit", (event) => {
    event.preventDefault();
    loadSummary();
  });

  loadSummary();
});

// Format date inputs in local time so the selected calendar day is not shifted by UTC.
function formatDate(date) {
  const localDate = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return localDate.toISOString().slice(0, 10);
}

// Read the filters, validate them, and cancel/ignore older requests before fetching data.
async function loadSummary() {
  const startDate = document.getElementById("startDate").value;
  const endDate = document.getElementById("endDate").value;
  const message = document.getElementById("message");
  if (startDate && endDate && startDate > endDate) {
    clearTable();
    showMessage(message, "Start date cannot be after end date.", "error");
    return;
  }

  if (activeRequestController) activeRequestController.abort();
  const controller = new AbortController();
  activeRequestController = controller;
  const requestId = ++requestSequence;
  const searchButton = document.querySelector(".btn-search");
  searchButton.disabled = true;
  searchButton.textContent = "Loading...";
  currentRows = [];
  updateStatCards({});
  message.className = "message hidden";
  showLoadingRows();

  const params = new URLSearchParams({
    startDate,
    endDate,
    productType: document.getElementById("productCategory").value,
    sortBy: document.getElementById("sortBy").value,
    gender: document.getElementById("genderFilter").value,
    status: document.getElementById("statusFilter").value,
  });

  try {
    const response = await fetch(`/api/admin/dashboard/salesOrderSummary?${params}`, {
      headers: { Authorization: `Bearer ${localStorage.getItem("token") || ""}` },
      signal: controller.signal,
    });
    const data = await response.json();
    if (requestId !== requestSequence) return;

    if (!response.ok || !data.success) {
      const error = new Error(data.message || `Request failed (${response.status}).`);
      error.status = response.status;
      throw error;
    }

    currentRows = Array.isArray(data.rows) ? data.rows : [];
    renderTable(currentRows);
    updateStatCards(data.summary || {});
  } catch (err) {
    if (requestId !== requestSequence || err.name === "AbortError") return;
    currentRows = [];
    document.getElementById("resultCount").textContent = "No data loaded";
    showTablePlaceholder("Unable to load records. Please try again.");
    updateStatCards({});
    showMessage(message, err.message || "Unable to load the sales summary.", "error");

    // A denied API response means the stored credentials are no longer authorized.
    if (err.status === 401 || err.status === 403) {
      localStorage.removeItem("token");
      window.setTimeout(() => { window.location.href = "/auth/login"; }, 1500);
    }
  } finally {
    if (requestId === requestSequence) {
      activeRequestController = null;
      searchButton.disabled = false;
      searchButton.textContent = "🔍 Search";
    }
  }
}

// Build table cells with textContent so database values can never become executable markup.
function renderTable(rows) {
  const tbody = document.getElementById("summaryTableBody");
  const count = document.getElementById("resultCount");
  tbody.replaceChildren();
  count.textContent = `${rows.length} record${rows.length === 1 ? "" : "s"} found`;

  if (rows.length === 0) {
    showTablePlaceholder("No records match your filter criteria.");
    return;
  }

  rows.forEach((row) => {
    const tr = document.createElement("tr");
    const date = row.orderDatetime
      ? new Date(row.orderDatetime).toLocaleString("en-SG", {
          day: "2-digit", month: "short", year: "numeric",
          hour: "2-digit", minute: "2-digit",
        })
      : "–";
    const gender = row.gender === "M" ? "Male" : row.gender === "F" ? "Female" : "–";
    const values = [
      `#${displayValue(row.orderId)}`,
      date,
      displayValue(row.customerName),
      gender,
      displayValue(row.productName),
      displayValue(row.productType),
      formatNumber(row.quantity),
      formatCurrency(row.unitPrice),
      formatCurrency(row.totalAmount),
    ];

    values.forEach((value, index) => {
      const td = document.createElement("td");
      td.textContent = value;
      if (index === 0 || index === 8) {
        const strong = document.createElement("strong");
        strong.textContent = value;
        td.replaceChildren(strong);
      }
      if (index === 5) td.classList.add("category-cell");
      tr.appendChild(td);
    });

    const statusCell = document.createElement("td");
    const badge = document.createElement("span");
    const status = displayValue(row.status);
    badge.className = `status-badge ${{
      COMPLETED: "status-completed",
      PACKING: "status-packing",
      CANCELLED: "status-cancelled",
    }[status] || ""}`;
    badge.textContent = status;
    statusCell.appendChild(badge);
    tr.appendChild(statusCell);
    tbody.appendChild(tr);
  });
}

// Read server-calculated aggregates; invalid or absent numeric values safely display as zero.
function updateStatCards(summary) {
  document.getElementById("statTotalOrders").textContent =
    formatNumber(summary.totalOrders);
  document.getElementById("statTotalRevenue").textContent =
    formatCurrency(summary.totalRevenue);
  document.getElementById("statTotalCustomers").textContent =
    formatNumber(summary.totalCustomers);
  document.getElementById("statAvgOrder").textContent =
    formatCurrency(summary.avgOrderValue);
}

// Convert database numeric strings without allowing null, NaN, or Infinity into the UI.
function numericValue(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatNumber(value) {
  return new Intl.NumberFormat("en-SG").format(numericValue(value));
}

function formatCurrency(value) {
  return new Intl.NumberFormat("en-SG", {
    style: "currency",
    currency: "SGD",
  }).format(numericValue(value));
}

function displayValue(value) {
  return value === null || value === undefined || value === "" ? "–" : String(value);
}

// Keep empty and loading states in the same table body without interpolating user data.
function showTablePlaceholder(text) {
  const tbody = document.getElementById("summaryTableBody");
  const row = document.createElement("tr");
  const cell = document.createElement("td");
  cell.colSpan = 10;
  cell.className = "table-placeholder";
  const content = document.createElement("div");
  content.className = "placeholder-content";
  const icon = document.createElement("div");
  icon.className = "placeholder-icon";
  icon.textContent = "📊";
  const description = document.createElement("p");
  description.textContent = text;
  content.append(icon, description);
  cell.appendChild(content);
  row.appendChild(cell);
  tbody.replaceChildren(row);
}

function showLoadingRows() {
  const tbody = document.getElementById("summaryTableBody");
  const count = document.getElementById("resultCount");
  count.textContent = "Loading...";
  tbody.replaceChildren();
  for (let index = 0; index < 5; index += 1) {
    const row = document.createElement("tr");
    row.className = "loading-row";
    for (let column = 0; column < 10; column += 1) {
      const cell = document.createElement("td");
      const placeholder = document.createElement("div");
      placeholder.className = "loading-cell";
      cell.appendChild(placeholder);
      row.appendChild(cell);
    }
    tbody.appendChild(row);
  }
}

// Clear an in-flight response as well as visible results when the filters are reset.
function clearTable() {
  if (activeRequestController) activeRequestController.abort();
  requestSequence += 1;
  activeRequestController = null;
  currentRows = [];
  const searchButton = document.querySelector(".btn-search");
  searchButton.disabled = false;
  searchButton.textContent = "🔍 Search";
  document.getElementById("resultCount").textContent = "No data loaded";
  showTablePlaceholder("Use the filters above and click Search to load data.");
  updateStatCards({});
}

function resetFilters() {
  const today = new Date();
  const sixMonthsAgo = new Date();
  sixMonthsAgo.setMonth(today.getMonth() - 6);
  document.getElementById("startDate").value = formatDate(sixMonthsAgo);
  document.getElementById("endDate").value = formatDate(today);
  document.getElementById("productCategory").value = "";
  document.getElementById("sortBy").value = "order_date_desc";
  document.getElementById("genderFilter").value = "";
  document.getElementById("statusFilter").value = "";
  clearTable();
  document.getElementById("message").className = "message hidden";
}

// Export the same visible result set, quoting CSV values and guarding spreadsheet formulas.
function exportCSV() {
  if (currentRows.length === 0) {
    showMessage(document.getElementById("message"), "No data to export. Please search first.", "error");
    return;
  }

  const headers = [
    "Order ID", "Order Date", "Customer Name", "Gender", "Product Name",
    "Category", "Quantity", "Unit Price", "Total Amount", "Status",
  ];
  const csvEscape = (value) => {
    let text = String(value === null || value === undefined ? "" : value);
    if (/^\s*[=+\-@]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
  };
  const records = currentRows.map((row) => [
    row.orderId,
    row.orderDatetime ? new Date(row.orderDatetime).toLocaleString("en-SG") : "",
    row.customerName,
    row.gender === "M" ? "Male" : row.gender === "F" ? "Female" : "",
    row.productName,
    row.productType,
    row.quantity,
    row.unitPrice,
    row.totalAmount,
    row.status,
  ]);
  const csv = [headers, ...records].map((record) => record.map(csvEscape).join(",")).join("\r\n");
  const blob = new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "sales-order-summary.csv";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function showMessage(element, message, type) {
  element.textContent = message;
  element.className = `message ${type}`;
}

function logout() {
  localStorage.clear();
  window.location.href = "/auth/login";
}
