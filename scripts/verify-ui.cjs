// An isolated HTTPS origin and an in-memory native bridge. No user account or device is touched.
const {chromium}=require('playwright')
const assert=require('node:assert/strict')
const path=require('node:path')
const root=path.join(__dirname,'..')
const errors=[]
async function open(browser){
  const page=await browser.newPage({viewport:{width:1366,height:900},timezoneId:'Europe/Moscow'})
  page.setDefaultTimeout(4500)
  page.on('pageerror',e=>errors.push(e.message))
  page.on('console',e=>{if(e.type()==='error')errors.push(e.text())})
  await page.clock.setFixedTime(new Date('2026-03-12T10:00:00Z'))
  await page.addInitScript(()=>{
    window.reminders=[]
    window.LifeHost={postMessage(json){
      const {id,op,args}=JSON.parse(json)
      let value
      switch(op){
        case 'info':value={platform:'android',notifications:false};break
        case 'notifications.request':value=true;break
        case 'notifications.replace':window.reminders=args.items;value=args.items.length;break
        case 'disk.status':value=!!sessionStorage.token;break
        case 'disk.connect':sessionStorage.token='connected';value=true;break
        case 'disk.disconnect':delete sessionStorage.token;value=true;break
        case 'disk.list':value=Object.keys(sessionStorage).filter(k=>k.startsWith('ld1-'));break
        case 'disk.read':value=sessionStorage[args.name];break
        case 'disk.write':
          if(sessionStorage[args.name])throw new Error('Duplicate upload')
          sessionStorage[args.name]=args.text;value=true;break
        case 'vault.get':value=sessionStorage.getItem(args.key);break
        case 'vault.set':if(args.value)sessionStorage.setItem(args.key,args.value);else sessionStorage.removeItem(args.key);value=true;break
        default:throw new Error('Unexpected bridge call '+op)
      }
      queueMicrotask(()=>window.onLifeMessage({id,ok:true,value}))
    }}
  })
  await page.route('**/*',r=>{
    const url=new URL(r.request().url())
    if(url.origin!=='https://diary.local')throw new Error('Unexpected network request')
    return r.fulfill({path:path.join(root,'web',url.pathname)})
  })
  await page.goto('https://diary.local/index.html')
  await page.waitForSelector('main .layout')
  return page
}
async function testUi(p){
  const el=sel=>p.locator(sel)
  const click=sel=>el(sel).first().click()
  const action=(act,id,scope='')=>click(scope+' [data-action="'+act+'"]'+(id?'[data-id="'+id+'"]':''))
  const modal=sel=>el('dialog '+sel)
  const submit=async(close=true)=>{
    await modal('[type=submit]').click()
    if(close)await el('dialog').waitFor({state:'hidden'})
  }
  async function add(type){
    await action('add')
    await action('new-'+type,null,'dialog')
  }
  const storeRead=async kind=>p.evaluate(async k=>{
    const store=await (await import('./store.js')).openStore()
    const result=store.all(k)
    store.close()
    return result
  },kind)
  const noOverflow=async()=>assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
  const capture=async name=>{
    if(process.env.DIARY_SCREENSHOTS)await p.screenshot({path:path.join(root,'build',name+'.png'),fullPage:true})
  }
  assert.equal(await el('.day').count(),31)
  await capture('empty')
  await action('jump','2026-02-28')
  assert.equal(await el('.day').count(),28)
  await action('today')
  assert.equal(await el('.day').count(),31)
  for(let i=0;i<2;i++){
    await add('event')
    await modal('[name=title]').fill('Workout '+i)
    if(i===0){
      await click('dialog summary')
      await click('dialog [name=icon][value="heart"]')
      await action('color','#c13d67','dialog')
      await modal('[name=star]').check()
    }else await modal('[name=visible]').uncheck()
    await submit()
  }
  const activities=await storeRead('event')
  assert.equal(activities.length,2)
  const pending=await p.evaluate(async()=>{
    const store=await (await import('./store.js')).openStore()
    const before=(await store.nextUpload()).revisions.length
    await store.commit(store.all('event').map(value=>({kind:'event',id:value.id,value})))
    const after=(await store.nextUpload()).revisions.length
    store.close()
    return [before,after]
  })
  assert.deepEqual(pending,[2,2])
  assert.equal(activities.find(e=>e.star).icon,'heart')
  assert.equal(activities.find(e=>e.star).color,'#c13d67')
  assert.equal(await el('.day.today .mark').count(),1)
  assert.deepEqual(await el('.activity[data-id=sport] .value').allTextContents(),['2','2','2'])
  await action('day','2026-03-12')
  await action('note',null,'dialog')
  await modal('textarea').fill('A private note <img src=x onerror=alert(1)>')
  await modal('[name=star]').check()
  await submit()
  await p.reload()
  await el('.note-text').waitFor()
  assert.match(await el('.note-text').innerText(),/private note <img/)
  assert.equal(await el('img').count(),0)
  await action('focus','sport')
  assert.equal(await el('.day.focused').count(),1)
  await action('period','week')
  assert.equal(await el('.as-week .day').count(),7)
  await action('period','year')
  assert.equal(await el('.dot-day').count(),365)
  await action('view','stats')
  assert.equal(await el('.heat-cell').count(),365)
  assert.deepEqual(await el('.summary strong').allTextContents(),['2','1','1'])
  assert.equal(await el('.favorite').count(),1)
  await action('focus','sport','aside')
  assert.equal(await el('.favorite').count(),2)
  await action('view','calendar')
  await action('period','month')
  await p.evaluate(async()=>{
    const store=await (await import('./store.js')).openStore()
    const id='2026-03-12'
    await store.importPacket('synthetic-conflict',[{
      kind:'note',id,revision:crypto.randomUUID(),device:crypto.randomUUID(),at:Date.now(),
      parents:[],value:{id,text:'A second note',star:true}
    }])
    store.close()
  })
  await p.reload()
  await action('conflicts')
  assert.equal(await modal('.variant').count(),2)
  await modal('[name=pick]').first().check()
  await modal('[name=merge]').check()
  await modal('[name=merged]').fill('Merged private note')
  await submit()
  assert.equal(await el('header [data-action=conflicts]').count(),0)
  assert.equal((await storeRead('note'))[0].text,'Merged private note')
  await add('task')
  await modal('[name=type]').selectOption('lenses')
  await modal('[name=mode]').selectOption('auto')
  await modal('[name=date]').fill('2026-03-10')
  await modal('[name=notify]').check()
  await submit()
  await click('.upcoming .complete')
  await el('.upcoming .task-main[title*="26"]').waitFor()
  assert.equal(await el('.upcoming .task').count(),1)
  await p.waitForFunction(()=>window.reminders[0]?.at===Date.parse('2026-03-26T09:00:00+03:00'))
  assert.equal(await p.evaluate(()=>window.reminders.length),1)
  await click('.day-detail .entry:has-text("Линзы")')
  await modal('[name=date]').fill('2026-03-11')
  await submit()
  await action('tab','tasks','aside')
  await el('.upcoming .task-main[title*="25"]').waitFor()
  await p.waitForFunction(()=>window.reminders[0]?.at===Date.parse('2026-03-25T09:00:00+03:00'))
  assert.equal(await p.evaluate(()=>window.reminders[0].at),Date.parse('2026-03-25T09:00:00+03:00'))
  await add('task')
  await modal('[name=mode]').selectOption('ask')
  await modal('[name=title]').fill('Manual')
  await submit()
  await click('.upcoming .complete')
  await modal('[name=date]').waitFor()
  assert.equal(await modal('[name=date]').inputValue(),'2026-03-26')
  await action('close',null,'dialog')
  assert.equal(await el('.upcoming .task').count(),1)
  assert.equal((await storeRead('event')).length,4)
  await add('task')
  await modal('[name=mode]').selectOption('ask')
  await modal('[name=title]').fill('Manual 2')
  await modal('[name=interval]').fill('2')
  await submit()
  await click('.upcoming .task-main:has-text("Manual 2")')
  await action('complete-date',null,'dialog')
  await modal('[name=date]').fill('2026-03-10')
  await submit(false)
  await modal('.modal-head:has-text("Продлить")').waitFor()
  assert.equal(await modal('[name=date]').inputValue(),'2026-03-12')
  await submit()
  assert.equal(await el('.upcoming .task').count(),2)
  await action('groups')
  await click('dialog [data-action=group-edit][data-id=""]')
  await modal('[name=name]').fill('Movement')
  await modal('[name=type-sport]').check()
  await submit()
  assert.equal(await el('.upcoming .task').count(),1)
  await action('tab','types','aside')
  await click('aside [data-action=type][data-id=""]')
  await modal('[name=name]').fill('Walk')
  await submit()
  assert.equal(await el('.metrics .type-row').count(),2)
  await el('#group').selectOption('all')
  await action('settings')
  await action('connect',null,'dialog')
  await modal('[name=secret]').fill('mock')
  await submit(false)
  await action('enable',null,'dialog')
  await modal('.secret').waitFor()
  await action('settings',null,'dialog')
  await action('sync',null,'dialog')
  await modal('p:has-text("Последний обмен")').waitFor()
  const encrypted=await p.evaluate(()=>{
    const keys=Object.keys(sessionStorage).filter(k=>k.startsWith('ld1-r-'))
    return keys.length>0&&keys.every(k=>!sessionStorage[k].includes('private note'))
  })
  assert.equal(encrypted,true)
  await action('close',null,'dialog')
  await p.evaluate(async()=>{
    const store=await (await import('./store.js')).openStore()
    const {types,mutation,addDays}=await import('./domain.js')
    const changes=[]
    for(let i=0;i<95;i++){
      const type=types[i%5]
      const e={id:crypto.randomUUID(),date:addDays('2026-03-12',-Math.floor(i*.73)),
        type:type.id,icon:type.icon,color:type.color,title:type.name,star:i%26===0,hidden:false,memo:''}
      changes.push(mutation('event',e))
    }
    for(let i=0;i<12;i++){
      const type=types[i%9]
      changes.push(mutation('task',{id:crypto.randomUUID(),date:addDays('2026-03-09',i*2),type:type.id,
        icon:type.icon,color:type.color,title:type.name,mode:'once',interval:14,unit:'day',hidden:false,memo:''}))
    }
    await store.commit(changes)
    store.close()
  })
  await p.reload()
  await el('.metrics').waitFor()
  await capture('month')
  await action('tab','tasks','aside')
  assert.equal(await el('.upcoming .task').count(),14)
  assert.equal(await el('.upcoming .task').evaluateAll(rows=>rows.filter(r=>r.offsetTop+r.offsetHeight<=r.parentNode.offsetTop+r.parentNode.clientHeight).length),10)
  assert.equal(await el('.upcoming').evaluate(e=>e.scrollHeight>e.clientHeight),true)
  assert.match(await el('.upcoming .task').first().innerText(),/Просрочено на 3 дня/)
  await capture('agenda')
  await action('tab','types','aside')
  await action('period','year')
  await action('focus','sport','aside')
  await capture('year')
  await action('view','stats')
  await capture('report')
  for(const width of [320,360,390,768,820,1024,1440]){
    await p.setViewportSize({width,height:815})
    await noOverflow()
    await action('view','calendar')
    await noOverflow()
    if(width<=800){
      await action('to-list')
      assert.equal(await el('aside').evaluate(e=>e.getBoundingClientRect().top<innerHeight),true)
      await p.evaluate(()=>window.scrollTo(0,0))
    }else assert.equal(await el('.to-list').isVisible(),false)
    await action('period','month')
    await noOverflow()
    if(width===390)await capture('mobile')
    await add('task')
    await click('dialog summary')
    await noOverflow()
    if(width===390)await capture('mobile-form')
    await action('close',null,'dialog')
    await action('period','year')
    await action('view','stats')
  }
  await action('view','calendar')
  await action('tab','tasks','aside')
  await click('.upcoming .task-main')
  await action('complete-date',null,'dialog')
  const changed=await p.evaluate(async()=>{
    const store=await (await import('./store.js')).openStore()
    const {agenda,mutation}=await import('./domain.js')
    const task=agenda(store.all('task'),store.all('event'))[0]
    await store.commit([mutation('task',{...store.get('task',task.id),title:'External change'})])
    store.close()
    return task.occurrence
  })
  await submit(false)
  await modal('.error').waitFor()
  assert.equal((await storeRead('event')).some(v=>v.id===changed),false)
  assert.deepEqual(errors,[])
  console.log('UI passed: persistence, counting, filtering, recurrences, reminders, groups, encrypted sync, scroll, seven viewport widths.')
}
;(async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true})
  try{await testUi(await open(browser))}
  finally{await browser.close()}
})().catch(err=>{console.error(err,errors);process.exitCode=1})
