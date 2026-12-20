// npm install --prefix /tmp/planning-browser playwright@1.58.2
// PLAYWRIGHT_MODULE=/tmp/planning-browser/node_modules/playwright/index.mjs node planning-system/scripts/check-app.mjs
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const base=process.env.APP_URL||'http://127.0.0.1:8080';
const out=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../artifacts');fs.mkdirSync(out,{recursive:true});
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE||undefined});
const page=await browser.newPage({viewport:{width:1440,height:1000}});const errors=[];
page.on('pageerror',e=>errors.push(e.message));
page.on('console',e=>{
 if(e.type()!=='error')return;
 if(e.location().url===new URL('/favicon.ico',base).href && e.text().includes('404'))return;
 errors.push(e.text());
});
const wait=()=>page.waitForFunction(()=>document.querySelector('#saved')?.textContent.includes('Сохранено на сервере')&&!document.querySelector('#toast')?.textContent.includes('Ошибка'));
const go=async id=>{await page.evaluate(id=>{location.hash=id},id);await page.waitForFunction(id=>document.body.dataset.view===id,id);assert.ok(await page.locator('#nav a').count()<=4)};
const role=async r=>{
 const content=await page.locator('#content').elementHandle();
 try {
  await page.locator('#role').selectOption(r);
  await page.waitForFunction(({content,role})=>!content.isConnected&&document.querySelector('#role').value===role,{content,role:r});
 } finally {
  await content.dispose();
 }
};
await page.goto(base);await wait();await page.locator('#dashboard h2').first().waitFor();await go('portfolio');
await page.locator('.project-card').first().waitFor();
await page.locator('#cards-search').fill('ERP');await page.locator('#cards-apply').click();
await page.locator('.project-card').first().waitFor();assert.equal(await page.locator('.project-card').count(),1);
const projectDownload=page.waitForEvent('download');await page.locator('#export-projects').click();
assert.equal((await projectDownload).suggestedFilename(),'Проекты.xlsx');
await page.locator('#cards-reset').click();await page.locator('.project-card').first().waitFor();
await page.screenshot({path:path.join(out,'app-portfolio.png'),fullPage:true});
await go('structure');
const epicId=await page.evaluate(()=>plan.items.find(x=>x.type==='EPIC').id);
await page.locator(`[data-need="${epicId}"]`).click();
await page.locator('#new-demand-item').waitFor();
assert.equal(await page.locator('#new-demand-item').inputValue(),epicId);
for (const type of ['Эпик','Релиз','Веха','Работа']) {
 assert.ok(await page.locator('#new-demand-item option').filter({hasText:type+' ·'}).count());
}
const assign=page.locator('[data-assign-demand]').first();
const demandId=await assign.getAttribute('data-assign-demand');
await assign.click();
assert.equal(await page.locator('#assignment-demand').inputValue(),demandId);
await page.locator('#assignment-employee').selectOption('employees/demo-2');
await page.locator('#assignment-hours').fill('2');await page.locator('#add-assignment').click();
await page.waitForFunction(()=>document.querySelector('#assignment-count')?.textContent.includes(': 2'));
const extraRow=page.locator('tbody tr').filter({has:page.locator('option[value="employees/demo-2"]:checked')});
await extraRow.locator('[data-cancel-assignment]').click();
await page.waitForFunction(()=>!pending&&document.querySelector('[data-assignment-status=CANCELLED]'));
await role('R-04');await page.locator('#availability-date').fill('2026-10-05');await page.locator('#availability-date').dispatchEvent('change');await page.waitForFunction(()=>document.querySelector('#resource-hours'));
await page.locator('#resource-hours').fill('6');await Promise.all([page.waitForResponse(r=>r.url().includes('/availability/')&&r.request().method()==='PUT'&&r.status()===200),page.locator('#save-resource-hours').click()]);await page.waitForFunction(()=>!pending);await page.locator('#availability-date').fill('2026-10-05');await page.locator('#availability-date').dispatchEvent('change');await page.locator('#resource-hours').waitFor();
await page.waitForFunction(()=>document.querySelector('#confirm-all-resources')?.disabled===false);
await page.locator('#confirm-all-resources').click();await page.waitForFunction(()=>document.querySelector('[data-assignment-status=CONFIRMED]'));
await role('R-02');await page.locator('#assignment-demand').waitFor();
await page.locator('#assignment-employee').selectOption('employees/demo-2');
const assignmentDownload=page.waitForEvent('download');await page.locator('#export-assignments').click();
assert.equal((await assignmentDownload).suggestedFilename(),'Назначения.xlsx');
await go('approval');await page.locator('[data-action="submit"]').click();await page.waitForFunction(()=>document.querySelector('.badge')?.textContent.includes('ON_REVIEW'));
await role('R-01');await page.waitForFunction(()=>document.querySelector('[data-action="approve"]')?.disabled===false);
await page.locator('[data-action="approve"]').click();await page.waitForFunction(()=>document.querySelector('.badge')?.textContent.includes('APPROVED'));
await page.locator('[data-action="activate"]').click();await page.locator('#confirm-yes').click();await page.waitForFunction(()=>document.querySelector('.badge')?.textContent.includes('ACTIVE'));
await page.reload();await wait();assert.match(await page.locator('.badge').first().innerText(),/ACTIVE/);
await role('R-02');
await go('structure');
const workKeys=await page.evaluate(()=>Object.fromEntries(plan.items.map(x=>[x.type,x.logicalItemId])));
const syncUrl='**/synchronization?view=execution';
const execution=[
 {workItemId:'epic',logicalItemId:workKeys.EPIC,assigneeName:'Ирина',status:'В работе',priority:'Высокий',plannedHours:8},
 {logicalItemId:workKeys.FEATURE,assigneeName:'Мария'}
];
await page.route(syncUrl,route=>route.fulfill({json:{execution}}));
const owner=id=>page.locator(`[data-execution="${id}"]`).first();
await owner(workKeys.EPIC).filter({hasText:'Ирина'}).waitFor();
assert.match(await owner(workKeys.FEATURE).innerText(),/Мария/);
execution.push({workItemId:'extra',type:'TASK',title:'Новая задача',parentId:'epic',logicalItemId:null,
 assigneeName:'Иван',plannedHours:3,status:'В работе',startDate:'2026-10-05',dueDate:'2026-10-06'});
const extra=page.locator('[data-tracker-child="extra"]');
await extra.waitFor();
assert.match(await extra.innerText(),/Иван/);
assert.equal(await extra.evaluate(row=>row.previousElementSibling.dataset.logical),workKeys.EPIC);
assert.equal(await page.evaluate(()=>draft().items.some(x=>x.name==='Новая задача')),false);
await go('gantt');
await extra.waitFor();
assert.match(await extra.innerText(),/Новая задача/);
execution.pop();
await extra.waitFor({state:'detached'});
await go('structure');
execution[0].assigneeName=null;
await owner(workKeys.EPIC).filter({hasText:'Не назначен'}).waitFor();
assert.match(await owner(workKeys.FEATURE).innerText(),/Мария/);
await page.unroute(syncUrl);
await go('forecast');await page.locator('[data-action="forecast"]').click();await page.waitForFunction(()=>document.querySelector('#content').textContent.includes('20000'));
await page.screenshot({path:path.join(out,'app-forecast.png'),fullPage:true});
await go('scenarios');await page.locator('[data-action="scenario"]').click();await page.waitForFunction(()=>document.querySelector('.badge')?.textContent.includes('DRAFT'));
await page.locator('#scenario-date').fill('2026-10-12');await page.locator('#scenario-date').dispatchEvent('change');await page.waitForFunction(()=>document.querySelector('#content').textContent.includes('срок изменён'));
await role('R-04');await go('resources');await page.waitForFunction(()=>document.querySelector('#confirm-all-resources')?.disabled===false);
await page.locator('#confirm-all-resources').click();await page.waitForFunction(()=>document.querySelector('[data-assignment-status=CONFIRMED]'));
await role('R-02');await go('approval');await page.locator('[data-action="submit"]').click();await page.waitForFunction(()=>document.querySelector('.badge')?.textContent.includes('ON_REVIEW'));
await role('R-01');await page.waitForFunction(()=>document.querySelector('[data-action="return"]')?.disabled===false);await page.locator('#return-comment').fill('Повторная оценка');await page.locator('[data-action="return"]').click();await page.waitForFunction(()=>document.querySelector('.badge')?.textContent.includes('DRAFT'));
await role('R-02');await go('attachments');await page.locator('#upload-file').setInputFiles({name:'evidence.txt',mimeType:'text/plain',buffer:Buffer.from('test evidence')});await page.locator('[data-action="attachment"]').click();await page.waitForFunction(()=>document.querySelector('#file-list').textContent.includes('evidence.txt'));
await go('structure');await page.locator('#project-name').fill('Проверка <script>window.xss=1</script>');await page.locator('#project-name').dispatchEvent('change');await page.waitForFunction(()=>document.querySelector('.eyebrow').textContent.includes('<script>'));
assert.equal(await page.evaluate(()=>window.xss),undefined);
await role('R-05');assert.equal(await page.locator('#nav a').count(),1);
await go('calendar');assert.match(await page.locator('#content').innerText(),/6 ч/);
await role('R-06');await page.locator('#nav a[href="#exchange"]').waitFor();assert.equal(await page.locator('nav a').count(),2);await go('exchange');
await page.screenshot({path:path.join(out,'app-exchange.png'),fullPage:true});
await page.setViewportSize({width:390,height:844});await page.screenshot({path:path.join(out,'app-mobile.png'),fullPage:true});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
await browser.close();assert.deepEqual(errors,[]);
const report={app:base,checks:['project cards and filters','project XLSX download','employee dropdown per work','assignment XLSX download','server persistence','resource conflict and confirmation','review and activation','scenario isolation','review return','forecast','file upload','XSS escaping','role navigation','personal calendar','mobile'],errors};
fs.writeFileSync(path.join(out,'browser-report.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report));
