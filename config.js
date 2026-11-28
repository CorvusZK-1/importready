// Settings Cory controls. Nothing here is secret.
export const CONFIG = {
  // Variants included in the free download (whole products only).
  FREE_VARIANT_LIMIT: 25,
  // Paid unlock. Leave empty until Cory creates his own Gumroad / Paddle / Polar product.
  // While empty, the page says plainly that the full-file unlock is not on sale yet and shows no buy button.
  PAYMENT_URL: "",
  PRICE_LABEL: "$18/month", // shown on the pricing card; the buy button stays hidden until PAYMENT_URL is set
  // Support Gmail. chrome.js fills every [data-contact] from this value.
  CONTACT_EMAIL: "importready.support@gmail.com",
  // A file that takes longer than this to read is stopped so it can't freeze the page.
  READ_TIMEOUT_MS: 20000,
};
