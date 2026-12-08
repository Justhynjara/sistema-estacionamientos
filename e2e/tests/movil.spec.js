import { test, expect } from '@playwright/test';

// App instalada en un iPhone: la hora y la cámara ocupan 59 px arriba y la barra de inicio 34 px abajo.
// Nada que haya que tocar puede quedar debajo.
test.use({ viewport: { width: 430, height: 932 }, isMobile: true, hasTouch: true });

test('en el teléfono a pantalla completa, la barra superior queda bajo la hora y la cámara', async ({ page, context }) => {
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 59, bottom: 34 } });
  await page.goto('/');
  const acceso = page.getByRole('button', { name: 'Acceso dueños' });
  const libre = async () => expect((await page.locator('.site-header').boundingBox()).y).toBeGreaterThanOrEqual(59);
  await expect(acceso).toBeVisible();
  await libre();
  await page.evaluate(() => window.scrollTo(0, 600));
  await libre();
  await acceso.click();
  await expect(page.getByRole('button', { name: 'Iniciar sesión' })).toBeVisible();
  await libre();
});
