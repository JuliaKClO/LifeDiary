import {openStore} from './store.js'
import {createSync} from './sync.js'
import {native,installed} from './bridge.js'
import {types,groups,today,validDate,day,addDays,shiftMonth,advance,shortDate,mergeDefaults,matches,agenda,completion,mutation,remove,schedule} from './domain.js'
import {btn,esc,icon,tone} from './ui.js'
import {render,renderHeader,dayDetail} from './views.js'
import {createAppearance} from './appearance.js'
import {dialog,modal,formError,noteForm,groupMenu,typeForm,groupForm,activityForm,updatePicker,addMenu,dateField} from './forms.js'
import {cloudControls} from './cloud-ui.js'

const app=document.querySelector('#app'),status=document.querySelector('#status')
const state={
  date:today(),period:'month',tab:'types',group:localStorage.getItem('group')||'all',
  stats:false,filter:'',syncState:'',prefs:JSON.parse(localStorage.getItem('reminders')||'{}')
}
let store,cloud,appearance,toastTimer,reminders=Promise.resolve()
function toast(message){
  clearTimeout(toastTimer)
  status.textContent=message
  status.hidden=false
  toastTimer=setTimeout(()=>{status.hidden=true},5000)
}
function error(err){
  if(dialog.open)formError(err)
  else toast(err.message||'Не удалось выполнить действие.')
}
function readData(){
  state.now=today()
  state.groups=mergeDefaults(groups,store.all('group'))
  state.types=mergeDefaults(types,store.all('type'))
  state.byType=new Map(state.types.map(t=>[t.id,t]))
  if(!state.groups.some(g=>g.id===state.group))state.group='all'
  if(!matches(state.byType.get(state.filter),state.group))state.filter=''
  state.notes=new Map(store.all('note').map(n=>[n.id,n]))
  state.events=store.all('event')
  state.tasks=agenda(store.all('task'),state.events)
  state.conflicts=store.conflicts()
}
function draw(){
  const scroll=app.querySelector('.upcoming')?.scrollTop||0
  document.querySelector('#top').innerHTML=renderHeader(state,appearance?.isOpen())
  app.innerHTML=render(state)
  if(scroll&&app.querySelector('.upcoming'))app.querySelector('.upcoming').scrollTop=scroll
}
function reconcile(){
  if(!installed)return
  const items=schedule(state.tasks,state.prefs,-Infinity)
  reminders=reminders.then(()=>native('notifications.replace',{items}))
    .catch(()=>toast('Дневник сохранён. Проверь разрешения на уведомления в настройках устройства.'))
}
function refresh(){
  readData()
  draw()
  reconcile()
}
function setGroup(id){
  state.group=id
  state.filter=''
  localStorage.setItem('group',id)
}
function selectType(type){
  if(!matches(type,state.group))setGroup(type.groups[0]||'all')
  if(state.filter&&state.filter!==type.id)state.filter=''
}
function assertUnchanged(kind,id,seen){
  if(JSON.stringify(store.get(kind,id))!==JSON.stringify(seen))throw new Error('Запись изменилась на другом устройстве. Открой её заново и сравни изменения.')
}
async function commit(changes,after){
  await store.commit(changes)
  after?.()
  refresh()
  cloud.queue()
}
function showDay(date){
  state.date=date
  draw()
  modal(shortDate(date,true),dayDetail(state,date,true))
}
function editNote(id){
  const old=store.get('note',id)
  noteForm(id,old,async f=>{
    const text=f.text.trim()
    if(!text)throw new Error('Добавь текст записи.')
    assertUnchanged('note',id,old)
    await commit([mutation('note',{id,text,star:!!f.star})],()=>{state.date=id})
    toast('Запись сохранена')
  })
}
function nameFrom(f){
  const name=f.name.trim()
  if(!name)throw new Error('Добавь название.')
  return name
}
function editGroup(id){
  const old=state.groups.find(g=>g.id===id)
  const before=JSON.stringify([state.groups,state.types])
  groupForm(state,old,async f=>{
    if(before!==JSON.stringify([state.groups,state.types]))throw new Error('Группы изменились. Открой настройки ещё раз.')
    const group={id:id||crypto.randomUUID(),name:nameFrom(f)}
    const changes=[mutation('group',group)]
    for(const t of state.types){
      const inGroup=t.groups.includes(group.id)
      if(inGroup===!!f['type-'+t.id])continue
      const assigned=inGroup?t.groups.filter(x=>x!==group.id):[...t.groups,group.id]
      changes.push(mutation('type',{...t,groups:assigned}))
    }
    await commit(changes,()=>setGroup(group.id))
  })
}
function editType(id){
  const old=store.get('type',id)
  typeForm(state,state.byType.get(id),async f=>{
    const item={id:id||crypto.randomUUID(),name:nameFrom(f),icon:f.icon,color:tone(f.color),
      groups:state.groups.filter(g=>f['group-'+g.id]).map(g=>g.id)}
    if(id)assertUnchanged('type',id,old)
    await commit([mutation('type',item)],()=>{selectType(item);state.tab='types'})
  })
}
function edit(kind,id,date){
  const isTask=kind==='task'
  const original=store.get(kind,id)
  const old=isTask?state.tasks.find(t=>t.id===id):original
  const start=old?.date||date
  activityForm(state,kind,old,start,async f=>{
    const type=state.byType.get(f.type)
    if(!validDate(f.date)||!isTask&&f.date>today())throw new Error('Проверь дату.')
    const value={...original,id:id||crypto.randomUUID(),type:f.type,date:f.date,
      title:f.title.trim()||type.name,memo:f.memo.trim(),icon:f.icon,color:tone(f.color),hidden:!f.visible,star:!!f.star}
    if(isTask){
      Object.assign(value,{mode:f.mode,interval:Number(f.interval)||14,unit:f.unit})
      if(f.mode!=='once')advance(f.date,value.interval,value.unit)
      if(old?.index){
        value.date=original.date
        if(start!==f.date)value.override={index:old.index,date:f.date}
      }
      if(f.notify&&!state.device.notifications){
        state.device.notifications=await native('notifications.request')
        if(!state.device.notifications)throw new Error('Уведомления отключены. Разреши их в системе или сними отметку напоминания.')
      }
    }else if(old?.continue&&start!==f.date){
      const source=store.get('task',old.taskId)
      if(source)advance(f.date,source.interval,source.unit)
      value.nextDate=null
    }
    if(id)assertUnchanged(kind,id,original)
    const changes=[mutation(kind,value)]
    if(!isTask&&old?.taskId&&start!==f.date){
      const task=store.get('task',old.taskId)
      if(task?.override?.index===old.index+1)changes.push(mutation('task',{...task,override:null}))
    }
    await commit(changes,()=>{
      if(isTask&&installed){
        state.prefs[value.id]={enabled:!!f.notify,days:Number(f.days),time:f.time}
        localStorage.setItem('reminders',JSON.stringify(state.prefs))
      }
      selectType(type)
      state.date=f.date
      state.tab=isTask?'tasks':'types'
      state.stats=false
    })
    toast(isTask&&f.notify&&!schedule(state.tasks,state.prefs).some(t=>t.id===state.tasks.find(v=>v.id===value.id)?.occurrence)
      ?'Задача сохранена. Время ближайшего напоминания уже прошло.':isTask?'Задача сохранена':'Занятие сохранено')
  })
}
function confirmRemove(kind,id){
  const before=store.get(kind,id)
  const description=kind==='task'?'Ближайшая задача и её повторы исчезнут. Уже выполненные дела останутся в дневнике.':
    before?.taskId?'Отметка исчезнет из статистики. При удалении последнего выполнения задача снова станет активной.':'Запись исчезнет из дневника и статистики.'
  modal('Удалить запись?',`<p>${description}</p>`,async()=>{
    assertUnchanged(kind,id,before)
    await commit([remove(kind,id)])
  },'Удалить')
}
async function finish(task,date){
  const source=task&&store.get('task',task.id)
  const events=store.all('event')
  const current=source&&agenda([source],events)[0]
  if(!current||JSON.stringify(current)!==JSON.stringify(task))
    throw new Error('Задача изменилась. Открой её заново и проверь данные.')
  const record=completion(task,date)
  const ask=task.mode==='ask'
  const next=ask?advance(date,task.interval,task.unit):null
  // The unchanged inputs make the store check their heads in the same transaction.
  const changes=[mutation('task',source),mutation('event',record)]
  const previous=events.find(event=>event.taskId===task.id&&event.index===task.index-1)
  if(previous)changes.push(mutation('event',previous))
  await commit(changes,()=>{state.date=date})
  if(ask){
    modal('Продлить задачу?',`<p>«${esc(task.title)}» уже записано в дневник за ${shortDate(date)}.</p>${dateField('Предлагаемый срок',next)}`,async f=>{
      if(!validDate(f.date)||f.date<=date)throw new Error('Выбери дату после выполнения.')
      assertUnchanged('event',record.id,record)
      await commit([mutation('event',{...record,continue:true,nextDate:f.date===next?null:f.date})])
    },'Продлить')
  }else{
    dialog.close()
    toast('Выполнено · '+shortDate(date)+'. Дату можно изменить в дневнике.')
  }
}
function go(next){
  if(!validDate(next)||day(next).getFullYear()<1000||day(next).getFullYear()>9998)return
  state.date=next
  draw()
}
async function handle(action,id,button){
  switch(action){
    case 'appearance':return appearance?.toggle()
    case 'close': return dialog.close()
    case 'add': return addMenu(state.date)
    case 'today': return go(today())
    case 'shift': {
      const n=Number(id)
      return go(state.stats||state.period==='year'?shiftMonth(state.date,12*n):state.period==='week'?addDays(state.date,7*n):shiftMonth(state.date,n))
    }
    case 'period':state.period=id;break
    case 'view':state.stats=id==='stats';break
    case 'tab':state.tab=id;break
    case 'to-list':return app.querySelector('aside').scrollIntoView({block:'start'})
    case 'zoom':state.period='month';state.stats=false;go(id);window.scrollTo(0,0);return
    case 'jump':return go(id)
    case 'day':return showDay(id)
    case 'note':return editNote(id)
    case 'groups':return groupMenu(state)
    case 'group-edit':return editGroup(id)
    case 'type':return editType(id)
    case 'focus':
      state.filter=state.filter===id?'':id
      if(window.matchMedia('(max-width:800px)').matches)window.scrollTo(0,0)
      break
    case 'color':{
      const form=button.form
      form.elements.color.value=id
      return updatePicker(form)
    }
    case 'new-task':return edit('task','',id)
    case 'new-event':return edit('event','',id)
    case 'task':case 'event':return edit(action,id)
    case 'delete':return confirmRemove(button.dataset.kind,id)
    case 'done':return finish(state.tasks.find(t=>t.id===id),today())
    case 'complete-date':{
      const task=state.tasks.find(t=>t.id===id)
      return modal('Выполнить задачу',`<p>${esc(task.title)}</p>${dateField('Фактическая дата',today(),'date',today())}`,
        f=>finish(task,f.date),'Готово')
    }
    default:return cloud.handle(action,id)
  }
  draw()
}
document.addEventListener('click',async e=>{
  const button=e.target.closest('button[data-action]')
  if(!button||button.disabled)return
  button.disabled=true
  try{await handle(button.dataset.action,button.dataset.id,button)}
  catch(err){error(err)}
  finally{button.disabled=false}
})
document.addEventListener('change',e=>{
  const {target}=e,form=target.form
  if(target.id==='group'){setGroup(target.value);draw()}
  if(target.name==='type')updatePicker(form,state.byType.get(target.value))
  if(target.name==='icon'||target.name==='color')updatePicker(form)
  if(target.name==='mode')form.querySelector('.repeat-settings').hidden=target.value==='once'
  if(target.name==='notify')form.querySelector('.notify-settings').hidden=!target.checked
})
async function start(){
  store=await openStore()
  state.device=await native('info')
  if(state.device.platform==='windows')appearance=createAppearance(document.querySelector('#appearance'),toast)
  cloud=cloudControls(state,store,createSync(store,native),refresh,toast)
  refresh()
  window.addEventListener('online',()=>cloud.queue(100))
  document.addEventListener('visibilitychange',()=>{
    if(!document.hidden){refresh();cloud.queue(200)}
  })
  setInterval(()=>{
    if(!document.hidden){
      if(state.now!==today())refresh()
      cloud.queue(100)
    }
  },60000)
  cloud.queue(100)
}
start().catch(e=>{app.innerHTML=`<p class="loading">Не удалось открыть дневник. ${esc(e.message)}</p>`})
