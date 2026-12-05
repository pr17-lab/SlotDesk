import { expect, test, type Page } from "@playwright/test";

const PHONE = "+91 98765 43210";

test("staff can sign up, create an example business and book a slot", async ({
  page,
}) => {
  await signUpWithExampleBusiness(page);

  // The first free slot shown, so the test works on any day and at any hour.
  await page
    .getByRole("button", { name: /^Book \d/ })
    .first()
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name", { exact: true }).fill("Asha Rao");
  await dialog.getByLabel("Phone number").fill("98765 43210");
  await dialog.getByLabel("Email (optional)").fill("asha@example.com");
  await dialog.getByRole("button", { name: "Book", exact: true }).click();

  await expect(page.getByText(/^Booked: Asha Rao, /)).toBeVisible();
  await page
    .getByRole("button", { name: /^Cancel booking for Asha Rao/ })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Cancel booking", exact: true })
    .click();

  // The dialog and the button that opened it are gone, so focus must land on
  // the note. jsdom cannot show this: Base UI's last focus move runs only in
  // a real browser.
  const note = page
    .getByRole("status")
    .filter({ hasText: /^Booking cancelled$/ });
  await expect(note).toBeVisible();
  await expect(note).toBeFocused();
});

// Uses Cloudflare's test keys (set in CI), so the real widget always passes.
test("a customer can book online, cancel with the link, and staff see it", async ({
  page,
  browser,
}) => {
  await signUpWithExampleBusiness(page);

  // Back on the business page, turn the booking page on. The example
  // business is already set up, so the page offers it in its Booking page box.
  await page.getByRole("link", { name: "Example Clinic" }).click();
  const link = `smoke-${Date.now()}`;
  await page.getByLabel("Booking page address").fill(link);
  // The page needs a phone number before it can be turned on.
  await page.getByLabel("Phone number").fill(PHONE);
  await page.getByRole("button", { name: "Turn on", exact: true }).click();
  await expect(page.getByText("Booking page turned on")).toBeVisible();

  // A customer, signed out, in a separate browser window.
  const customer = await browser.newContext();
  const shop = await customer.newPage();
  await shop.goto(`/book/${link}`);
  // The business name heads the page.
  await expect(shop.getByRole("banner")).toContainText("Example Clinic");
  await expect(
    shop.getByRole("heading", { name: "Book a time" }),
  ).toBeVisible();
  await expect(shop.getByRole("link", { name: PHONE })).toBeVisible();
  // A week ahead, so the booking is more than 24 hours away and gets a
  // cancel link.
  await shop.getByRole("link", { name: "Next 7 days" }).click();
  await shop
    .getByRole("button", { name: /^Book \d/ })
    .first()
    .click();
  const dialog = shop.getByRole("dialog");
  await dialog.getByLabel("Your name").fill("Pat Lee");
  await dialog.getByLabel("Phone number").fill("98765 43210");
  await dialog.getByLabel("Email (optional)").fill("pat@example.com");

  // The widget takes a moment to pass. Until it does, the page only says
  // "Please complete the check first" and sends nothing, so click again.
  const booked = shop.getByRole("heading", { name: "You're booked" });
  await expect(async () => {
    if (await booked.isVisible()) return;
    await dialog
      .getByRole("button", { name: "Book", exact: true })
      .click({ timeout: 1000 });
    await expect(booked).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 15_000 });

  // The link works in a real browser: the secret after # reaches the page.
  const cancelLink = await shop.getByLabel("Your cancel link").inputValue();
  const manage = await customer.newPage();
  await manage.goto(cancelLink);
  await manage.getByRole("button", { name: "Cancel booking" }).click();
  await manage
    .getByRole("dialog")
    .getByRole("button", { name: "Cancel booking" })
    .click();
  const cancelled = manage.getByText(
    "Booking cancelled. The time is free again.",
  );
  await expect(cancelled).toBeVisible();
  await expect(cancelled).toBeFocused();
  await expect(
    manage.getByRole("link", { name: "Book another time" }),
  ).toBeVisible();
  await customer.close();

  // Staff see the booking, made online and now cancelled. The business has
  // one room, so its page offers Open schedule.
  await page.reload();
  await page.getByRole("link", { name: "Open schedule" }).click();
  await page.getByRole("link", { name: "Next 7 days" }).click();
  const row = page.getByRole("listitem").filter({ hasText: "pat@example.com" });
  await expect(row.getByText("Online", { exact: true })).toBeVisible();
  await expect(row.getByText("Cancelled", { exact: true })).toBeVisible();
});

// The page has no dark theme, so a device in dark mode must see the same
// colours. This would have caught the bug fixed in PR #47.
test("dark mode looks the same as light mode", async ({ page }) => {
  await page.goto("/sign-in");
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();

  await page.emulateMedia({ colorScheme: "light" });
  const light = await readColours(page);
  await page.emulateMedia({ colorScheme: "dark" });
  const dark = await readColours(page);

  expect(light.length).toBeGreaterThan(0);
  expect(dark).toEqual(light);
});

// A new account each run, so the test never depends on old data. "Create an
// example business" makes a business with a room, a service and weekday hours
// and ends on that room's schedule.
async function signUpWithExampleBusiness(page: Page) {
  const email = `smoke-${Date.now()}@example.com`;

  await page.goto("/sign-up");
  await page.getByLabel("Name").fill("Smoke Test");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("a long smoke test password");
  await page.getByRole("button", { name: "Create account" }).click();

  await expect(
    page.getByRole("heading", { name: "Your businesses" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Create an example business" })
    .click();
  await expect(
    page.getByRole("heading", { name: "Consultation room" }),
  ).toBeVisible();
}

function readColours(page: Page) {
  return page.locator("body, input, button, a").evaluateAll((elements) =>
    elements.map((element) => {
      const style = getComputedStyle(element);
      return `${element.tagName} ${style.backgroundColor} ${style.borderColor} ${style.boxShadow} ${style.color}`;
    }),
  );
}
