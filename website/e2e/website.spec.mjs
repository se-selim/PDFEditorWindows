import {test,expect} from '@playwright/test';
const paths=['/','/windows/','/pricing/','/download/','/features/ocr/','/features/merge-pdf/','/features/convert-pdf/','/guides/','/guides/merge-pdfs-offline/','/guides/ocr-scanned-pdf/','/guides/annotate-and-sign/','/support/','/privacy/','/terms/','/changelog/','/checkout/cancel/'];
test('all pages render metadata, a single H1 and working local links',async({page,request})=>{
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  const links=new Set();
  for(const path of paths){
    const response=await page.goto(path);expect(response.status()).toBe(200);
    await expect(page.locator('h1')).toHaveCount(1);
    expect(await page.title()).toContain('PDF Editor');
    expect(await page.locator('meta[name=description]').getAttribute('content')).toBeTruthy();
    for(const href of await page.locator('a[href^="/"]').evaluateAll(items=>items.map(x=>x.getAttribute('href').split('#')[0])))links.add(href);
  }
  for(const href of links)expect((await request.get(href)).status(),href).toBe(200);
  expect(errors).toEqual([]);
  expect((await request.get('/does-not-exist/')).status()).toBe(404);
  expect((await request.get('/sitemap.xml')).status()).toBe(200);
});
test('sample tools and searchable help work',async({page})=>{
  await page.goto('/');await page.getByRole('button',{name:'◩ Highlight'}).click();
  await expect(page.getByRole('button',{name:'◩ Highlight'})).toHaveAttribute('aria-pressed','true');
  await expect(page.locator('[data-demo-status]')).toHaveText('Highlight added to the sample');
  await page.getByRole('button',{name:'▤ Reorder'}).click();await expect(page.locator('.mini-page').first()).toContainText('02');
  await page.getByRole('button',{name:'T OCR'}).click();await expect(page.locator('.workbench')).toHaveClass(/demo-ocr/);
  await page.goto('/support/');await page.getByRole('searchbox').fill('OCR');await expect(page.locator('[data-topic]:visible')).toHaveCount(1);
  await page.getByRole('searchbox').fill('no-such-topic');await expect(page.getByRole('status')).toHaveText('0 matching help topics');
});
test('unconfigured purchases and missing order are honest states',async({page})=>{
  await page.goto('/pricing/');await expect(page.getByRole('button',{name:'Pay with Stripe'})).toBeDisabled();await expect(page.getByRole('button',{name:'PayPal'})).toBeDisabled();
  await expect(page.locator('#payment-message')).toContainText('opening soon');
  await page.goto('/checkout/success/');await expect(page.locator('#order-status')).toContainText('No order found');await expect(page.locator('#license-result')).toBeHidden();
});
test('mobile layouts do not overflow; keyboard and reduced motion remain usable',async({page})=>{
  await page.setViewportSize({width:390,height:844});await page.emulateMedia({reducedMotion:'reduce'});
  for(const path of ['/','/pricing/','/windows/','/support/','/guides/','/download/']){await page.goto(path);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),path).toBe(true);}
  await page.goto('/');await page.keyboard.press('Tab');await expect(page.getByRole('link',{name:'Skip to content'})).toBeFocused();
  await page.locator('h1').click();
  await page.screenshot({path:'test-results/home-mobile.png',fullPage:true});
  await page.setViewportSize({width:1440,height:1000});await page.screenshot({path:'test-results/home-full.png',fullPage:true});
});
test('enabled checkout submits selected provider, email and agreement without a client price',async({page})=>{
  await page.route('**/api/config',route=>route.fulfill({json:{stripe:true,paypal:true}}));
  let submitted;
  await page.route('**/api/checkout/paypal',route=>{submitted=route.request().postDataJSON();return route.fulfill({json:{url:'http://localhost:4321/checkout/cancel/'}});});
  await page.goto('/pricing/');await page.getByLabel('Email for your license').fill('buyer@example.com');
  await page.getByRole('checkbox').check();await page.getByRole('button',{name:'PayPal'}).click();
  await expect(page).toHaveURL(/checkout\/cancel/);expect(submitted).toEqual({email:'buyer@example.com',acceptTerms:true});
});
