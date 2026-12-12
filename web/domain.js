// Calendar days are local civil dates, independent of DST and UTC offsets.
export const pad = n => String(n).padStart(2, '0')
export const ymd = date => `${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())}`
export const today = () => ymd(new Date())
export const day = iso => new Date(iso + 'T12:00:00')
export const validDate = iso => typeof iso === 'string' && /^\d{4}-\d\d-\d\d$/.test(iso) && ymd(day(iso)) === iso
export const addDays = (iso,n) => {
  const d=day(iso)
  d.setDate(d.getDate()+n)
  return ymd(d)
}
export const daysBetween = (a,b) => Math.round((Date.parse(a)-Date.parse(b))/86400000)
export const monday = iso => addDays(iso,-((day(iso).getDay()+6)%7))
export const monthStart = iso => iso.slice(0,7)+'-01'
export const yearStart = iso => iso.slice(0,4)+'-01-01'
export const shiftMonth = (iso,n) => {
  const d=day(iso)
  const target=d.getMonth()+n
  const last=new Date(d.getFullYear(),target+1,0,12).getDate()
  return ymd(new Date(d.getFullYear(),target,Math.min(last,d.getDate()),12))
}
export function advance(iso,interval,unit) {
  if(!Number.isInteger(interval) || interval<1 || interval>3660) throw new Error('Проверь интервал повтора.')
  const next=unit==='month'?shiftMonth(iso,interval):addDays(iso,interval*(unit==='week'?7:1))
  if (!validDate(next)) throw new Error('Дата повтора выходит за пределы календаря.')
  return next
}
export const shortDate = (iso,year=false) => day(iso).toLocaleDateString('ru-RU',{
  day:'numeric', month:'long', ...(year?{year:'numeric'}:{})
})
export const word = (n,one,few,many) => n%100>=11&&n%100<=14?many:n%10===1?one:n%10>=2&&n%10<=4?few:many
export const weekdays = ['Пн','Вт','Ср','Чт','Пт','Сб','Вс']
export const months = ['Январь','Февраль','Март','Апрель','Май','Июнь','Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь']

export const groups = [{id:'life',name:'Мой год'},{id:'plans',name:'Планы и рутина'}]
export const types = [
  ['sport','Тренировки','dumbbell','#c24b25','life'],
  ['meeting','Встречи','users','#087865','life'],
  ['game','Игры','gamepad','#7943b9','life'],
  ['work','Работа','briefcase','#2766b0','life'],
  ['special','Важное','star','#aa650a','life'],
  ['lenses','Линзы','eye','#7845a9','plans'],
  ['water','Фильтр поилки','droplets','#136bb5','plans'],
  ['pet','Забота о кошке','cat','#137c70','plans'],
  ['home','Дом','home','#926522','plans'],
  ['other','Другие дела','circle','#596679','plans']
].map(([id,name,icon,color,group])=>({id,name,icon,color,groups:[group]}))
export const mergeDefaults=(defaults,saved)=>Array.from(new Map([...defaults,...saved].map(v=>[v.id,v])).values())
export const matches=(type,group)=>group==='all'||type?.groups.includes(group)
export const mutation=(kind,value)=>({kind,id:value.id,value})
export const remove=(kind,id)=>({kind,id,value:null})
export const occurrenceId=(taskId,index)=>taskId+'_'+index

// Only the next task needs a date. Past occurrences keep the original history.
export function nextTask(task, latest) {
  const index=latest?latest.index+1:0
  if (latest && !latest.continue) return null
  let date=task.date
  if(latest)date=latest.nextDate||advance(latest.date,task.interval,task.unit)
  if(task.override?.index===index)date=task.override.date
  return {...task,index,date,occurrence:occurrenceId(task.id,index)}
}
export function agenda(tasks,events) {
  const history=new Map()
  events.forEach(event=>{
    if(event.taskId && (!history.has(event.taskId)||event.index>history.get(event.taskId).index))history.set(event.taskId,event)
  })
  return tasks.map(task=>nextTask(task,history.get(task.id))).filter(Boolean)
    .sort((a,b)=>a.date.localeCompare(b.date)||a.title.localeCompare(b.title,'ru'))
}
export function completion(task,date,options={}) {
  if(!validDate(date)||date>today()) throw new Error('Дата выполнения должна быть сегодняшней или более ранней.')
  const more=task.mode==='auto'||(task.mode==='ask' && options.renew===true)
  if(more)advance(date,task.interval,task.unit)
  const record={
    id:task.occurrence, taskId:task.id, index:task.index, date,
    title:task.title, type:task.type, icon:task.icon, color:task.color,
    memo:task.memo||'', hidden:task.hidden||false, star:task.star||false,
    scheduled:task.date, continue:more, nextDate:more?options.nextDate||null:null
  }
  return record
}
export function totals(events,iso) {
  const start=monday(iso),end=addDays(start,7)
  const result=new Map()
  for (const e of events) {
    const row=result.get(e.type)||[0,0,0]
    if(e.date>=start&&e.date<end)row[0]++
    if(e.date.slice(0,7)===iso.slice(0,7))row[1]++
    if(e.date.slice(0,4)===iso.slice(0,4))row[2]++
    result.set(e.type,row)
  }
  return result
}
export function urgency(date,now=today()) {
  const delta=daysBetween(now,date)
  return delta < -1 ? 0 : 0.9*(10+58*(1-Math.exp(-(delta+1)/4)))
}
export function schedule(tasks,prefs,now=Date.now()) {
  const items=[]
  for(const task of tasks) {
    const pref=prefs[task.id]
    if(!pref?.enabled||!/^([01]\d|2[0-3]):[0-5]\d$/.test(pref.time))continue
    const at=new Date(addDays(task.date,-Number(pref.days||0))+'T'+pref.time+':00').getTime()
    // Reconciliation can include due reminders so the host can retain ones already queued.
    if(at>0&&at>now)items.push({id:task.occurrence,title:task.title,at})
  }
  return items.sort((a,b)=>a.at-b.at)
}
export function indexByDate(records) {
  const map=new Map()
  for(const r of records){
    if(!map.has(r.date)) map.set(r.date,[])
    map.get(r.date).push(r)
  }
  return map
}
