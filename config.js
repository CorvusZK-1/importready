// Public site settings. Nothing here is secret.
export const CONFIG = {
  // Variants included in the free download (whole products only).
  FREE_VARIANT_LIMIT: 25,
  // Paid unlock. Public Polar hosted checkout link; no secret belongs here.
  // While empty or not https, the page says the full-file plan is not on sale yet and shows no buy button.
  PAYMENT_URL: "https://buy.polar.sh/polar_cl_tM42hoXeceyJzrjYhGPbGtMHLbKTVxVaXOr3H2tFtM6",
  // Public Polar checkout link for the $49 one-time done-for-you product. No secret belongs here.
  // While empty or not https, the page shows a disabled "coming soon" button and no link.
  DFY_PAYMENT_URL: "https://buy.polar.sh/polar_cl_B6wf2whT8xxygWQC0zxHVuATCctDZDAeqBOfT4Btpmm",
  PRICE_LABEL: "$18/month", // shown on the pricing card; the buy button stays hidden until PAYMENT_URL is set
  // Support Gmail. chrome.js fills every [data-contact] from this value.
  CONTACT_EMAIL: "importready.support@gmail.com",
  // A file that takes longer than this to read is stopped so it can't freeze the page.
  READ_TIMEOUT_MS: 20000,
  // Public Polar identifiers used only to check a license key. Not secrets.
  ORGANIZATION_ID: "c54b0a62-c0a1-4ea2-9ef8-2c0b6cc041bc",
  LICENSE_BENEFIT_ID: "afbb23b6-8748-4482-a254-467385c85607",
};
