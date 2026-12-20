import assert from 'node:assert/strict';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const browser=await chromium.launch({headless:true});
try {
  const page=await browser.newPage();
  await page.goto('http://localhost:8080/');
  await page.locator('#username').fill('planner');
  await page.locator('#password').fill('local-planning-demo');
  await page.locator('#kc-login').click();
  await page.waitForURL('http://localhost:8080/');
  await page.waitForFunction(()=>document.querySelector('#saved')?.textContent.includes('Сохранено на сервере'));
  assert.equal(await page.locator('#role').isVisible(),false);
  const switchUser=page.getByRole('button',{name:'Сменить пользователя'});
  await switchUser.click();
  await page.locator('#confirm-no').click();
  assert.equal(await switchUser.isVisible(),true);
  await switchUser.click();
  await page.locator('#confirm-yes').click();
  await page.locator('#password').waitFor();
  const restart=page.locator('#reset-login');
  if(await restart.isVisible())await restart.click();
  await page.locator('#username').waitFor();
  await page.locator('#username').fill('resource');
  await page.locator('#password').fill('local-planning-demo');
  await page.locator('#kc-login').click();
  await page.waitForURL('http://localhost:8080/');
  await page.waitForFunction(()=>document.querySelector('#saved')?.textContent.includes('Сохранено на сервере'));
  assert.equal(await switchUser.isVisible(),true);
  console.log('Keycloak browser: Authorization Code + PKCE passed');
} finally {
  await browser.close();
}
