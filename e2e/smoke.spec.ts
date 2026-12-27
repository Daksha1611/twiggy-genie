import { expect, test, type Page } from '@playwright/test';

const PASSWORD = 'a long password';

/** Signs up and fills in the profile; returns the email. */
async function onboard(page: Page): Promise<string> {
  const email = `e2e-${Date.now()}-${Math.random().toString(36).slice(2)}@example.test`;
  await page.goto('/signup');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();

  await expect(page).toHaveURL(/\/onboarding$/);
  await page.getByLabel('City').selectOption('Pune');
  await page.getByLabel('Delivery address').fill('12 Test Lane');
  await page.getByText('No meat or egg').click();
  await page.getByRole('button', { name: 'Peanut' }).click();
  await page.getByLabel(/Usual budget/).fill('1500');
  await page.getByRole('button', { name: 'Start ordering' }).click();
  await expect(page.getByTestId('profile-badges')).toContainText('No peanut');
  return email;
}

test('sign up, say what you want, confirm, and watch the order', async ({ page }) => {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.message));
  page.on('console', (message) => {
    if (/Content Security Policy/i.test(message.text())) problems.push(message.text());
  });
  const email = await onboard(page);

  await page.getByTestId('chat-input').fill('something spicy and veg');
  await page.keyboard.press('Enter');

  const preview = page.getByTestId('preview-card');
  await expect(preview).toBeVisible();
  await expect(preview).toContainText('Safety receipt');
  await expect(preview).toContainText('✓');
  // The arguments and result of a tool call open from its chip.
  const chip = page.getByTestId('tool-chip').filter({ hasText: 'search_restaurants' });
  await chip.locator('summary').click();
  await expect(chip).toContainText('something spicy and veg');

  // The same chat in a second tab, before anything is confirmed.
  await expect(page.locator('button[aria-label="Send"] .animate-spin')).toHaveCount(0);
  const other = await page.context().newPage();
  await other.goto('/');
  await expect(other.getByTestId('yes-button')).toBeVisible();

  await page.getByTestId('yes-button').click();
  const tracker = page.getByTestId('order-tracker');
  await expect(tracker).toBeVisible();
  // One yes, one order: the other tab is told so, and its button goes.
  await other.getByTestId('yes-button').click();
  await expect(other.getByRole('alert')).toBeVisible();
  await expect(other.getByTestId('yes-button')).toHaveCount(0);
  await other.close();
  await expect(tracker).toContainText('Cancel order');
  // Live, without a reload, all the way.
  await expect(tracker).toHaveAttribute('data-status', 'DELIVERED', { timeout: 60_000 });

  // The chat is the server's: a reload, and signing in again, both bring it back.
  await page.reload();
  await expect(page.getByTestId('order-tracker')).toBeVisible();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByTestId('order-tracker')).toBeVisible();
  await page.getByRole('button', { name: 'New chat' }).click();
  await expect(page.getByTestId('usual-chip')).toBeVisible();
  expect(problems).toEqual([]);
});

test('order by voice, start to finish', async ({ page }) => {
  // A stand-in for the browser's recogniser, which needs a real microphone: each start "hears"
  // the next line.
  await page.addInitScript(() => {
    const heard = ['something spicy and veg', 'yes'];
    class Recognition {
      onresult: ((event: unknown) => void) | null = null;
      onend: (() => void) | null = null;
      start() {
        const transcript = heard.shift();
        setTimeout(() => {
          if (transcript) this.onresult?.({ results: [[{ transcript }]] });
          this.onend?.();
        }, 50);
      }
      abort() {}
    }
    Object.assign(window, { SpeechRecognition: Recognition });
  });
  await onboard(page);
  const chips = page.getByTestId('ideas-headline');
  await expect(chips).toContainText('Ideas for');

  await page.getByRole('button', { name: 'Speak' }).click();
  await expect(page.getByTestId('preview-card')).toBeVisible();
  await expect(page.locator('button[aria-label="Send"] .animate-spin')).toHaveCount(0);

  await page.getByRole('button', { name: 'Speak' }).click();
  await expect(page.getByTestId('order-tracker')).toBeVisible();
});

test('two people build one group order, each by their own rules', async ({ page, browser }) => {
  await onboard(page);
  await page.getByRole('link', { name: 'Group' }).click();
  await page.getByRole('button', { name: 'Start' }).first().click();
  await expect(page).toHaveURL(/\/g\/[A-Z0-9]{8}$/);

  // A second person, in their own browser session, opens the link before signing up.
  const context = await browser.newContext();
  const friend = await context.newPage();
  await friend.goto(page.url());
  await expect(friend).toHaveURL(/\/login$/);
  await onboard(friend);
  // Back at the invite without opening the link again.
  await expect(friend).toHaveURL(page.url());
  await friend.getByRole('button', { name: /^Add / }).first().click();

  await page.getByRole('button', { name: /^Add / }).first().click();
  await expect(page.getByTestId('group-person')).toHaveCount(2);
  await expect(page.getByTestId('group-person').nth(1)).toContainText('×');
  await expect(friend.getByRole('button', { name: 'Review order' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Review order' }).click();
  await page.getByRole('button', { name: 'Yes, place order' }).click();
  await expect(page.getByTestId('group-placed')).toBeVisible();
  await expect(friend.getByTestId('group-placed')).toBeVisible({ timeout: 15_000 });
  await context.close();
});

test('a change made over MCP appears in the open cart', async ({ page, request, isMobile }) => {
  await onboard(page);
  await page.getByRole('link', { name: 'Connect' }).click();
  await page.getByLabel('Token label').fill('e2e');
  await page.getByRole('button', { name: 'Create' }).click();
  const shown = page.getByTestId('new-token').locator('pre');
  await expect(shown).toHaveText(/^twg_/);
  const token = (await shown.innerText()).trim();
  await page.getByRole('link', { name: 'Chat' }).click();
  await expect(page.getByTestId('chat-input')).toBeEnabled();

  // An outside agent, with its own token and no cookie of the page's.
  async function tool(name: string, args: object) {
    const res = await request.post('/mcp', {
      headers: {
        authorization: `Bearer ${token}`,
        accept: 'application/json, text/event-stream',
      },
      data: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
    });
    const body = (await res.json()) as { result: { structuredContent: Record<string, unknown> } };
    return body.result.structuredContent;
  }
  const found = (await tool('search_restaurants', { query: 'paneer' })) as {
    restaurants: { matching_dishes: { id: string; name: string }[] }[];
  };
  const dish = found.restaurants[0]!.matching_dishes[0]!;
  await tool('add_to_cart', { dish_id: dish.id, quantity: 2 });

  if (isMobile) await page.getByRole('button', { name: /^Cart · 2/ }).click();
  const item = page.getByTestId('cart-item').filter({ visible: true });
  await expect(item).toContainText(dish.name);
  await tool('clear_cart', {});
  await expect(item).toHaveCount(0);
});
