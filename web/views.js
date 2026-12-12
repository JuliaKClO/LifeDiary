import {today,day,pad,addDays,daysBetween,monday,monthStart,yearStart,shiftMonth,shortDate,word,months,weekdays,totals,urgency,indexByDate,matches} from './domain.js'
import {btn,icon,mark,esc,tone,option,range,tabs,empty} from './ui.js'

const periodNames=[['week','Неделя'],['month','Месяц'],['year','Год']]
const countText=n=>n+' '+word(n,'занятие','занятия','занятий')
const dayText=n=>n+' '+word(n,'день','дня','дней')
function periodTitle({date,period,stats}){
  if(stats||period==='year')return date.slice(0,4)
  if(period==='week'){
    const a=monday(date),b=addDays(a,6)
    return (monthStart(a)===monthStart(b)?day(a).getDate():shortDate(a,yearStart(a)!==yearStart(b)))+' – '+shortDate(b,true)
  }
  return months[day(date).getMonth()]+' '+date.slice(0,4)
}
export function renderHeader(s,appearanceOpen){
  const count=s.conflicts.length
  return `<header><div class="brand"><span class="logo">${icon('book',22)}</span>Дневник жизни</div>
    <nav>${tabs('view',[['calendar',icon('calendar')+'Календарь'],['stats',icon('stats')+'Статистика']],s.stats?'stats':'calendar')}</nav>
    <div class="actions">${count?btn('conflicts','Различия · '+count,'','warning'):''}
      ${s.device.platform==='windows'?btn('appearance',icon('palette',20)+'<span>Оформление</span>','','appearance-toggle','Оформление',`aria-controls="appearance" aria-expanded="${appearanceOpen}"`):''}
      ${btn('settings',icon('cloud',22)+`<i id="sync-dot" class="${s.syncState}"></i>`,'','square','Синхронизация и настройки')}
      ${btn('add',icon('plus')+'Добавить','','primary')}</div>
    </header>`
}
function controls(s){
  return `<div class="controls">
    <div class="period">${btn('shift',icon('prev'),'-1','square','Предыдущий период')}<h1>${periodTitle(s)}</h1>${btn('shift',icon('next'),'1','square','Следующий период')}
    ${btn('today','Сегодня','','light')}</div>
    ${s.stats?'':tabs('period',periodNames,s.period)}
    <div class="group"><div>${icon('layers')}<select id="group" aria-label="Группа занятий">${option('all','Все занятия',s.group)}${s.groups.map(g=>option(g.id,g.name,s.group)).join('')}</select></div>${btn('groups',icon('sliders'),'','square','Настроить группы и занятия')}${btn('to-list',icon('list',16)+'Список','','light to-list')}</div>
  </div>`
}
function dayMarks(s,date,items,mini,week){
  const focus=s.filter&&items.some(v=>v.type===s.filter)
  const list=s.filter?[...items].sort((a,b)=>Number(b.type===s.filter)-Number(a.type===s.filter)):items
  const max=mini?(items.length>4?2:4):week?Infinity:8
  const markers=list.slice(0,max).map(v=>{
    const dim=s.filter&&v.type!==s.filter
    const badge=mark(v,(dim?'dim ':'')+(v.occurrence?'planned':''))
    return week?`<span class="stamp">${badge}${esc(v.title)}</span>`:badge
  }).join('')
  const heat=Math.max(0,...items.filter(v=>v.occurrence).map(v=>urgency(v.date,s.now)))
  const note=s.notes.get(date),isToday=date===s.now,isSelected=date===s.date
  const num=day(date).getDate()
  const label=shortDate(date,true)+(items.length?' · '+items.map(e=>e.title).join(', '):'')
  const number=`<span class="num">${week?weekdays[(day(date).getDay()+6)%7]+' ':''}${num}${note?'<i></i>':''}</span>`
  const overflow=items.length>max?`<small>+${items.length-max}</small>`:''
  const body=mini?(markers+overflow||number):`${number}<span class="symbols">${markers}${overflow}</span>`
  return btn(mini?'zoom':'day',body,date,[mini?'dot-day':'day',isToday?'today':'',isSelected?'picked':'',focus?'focused':'',heat?'due':''].join(' '),
    label,`style="--heat:${heat.toFixed(2)}%" ${isToday?'aria-current="date"':''}`)
}
function grid(s,date,byDay,mode){
  const mini=mode==='year',week=mode==='week'
  const first=week?monday(date):monthStart(date)
  const start=monday(first)
  const offset=daysBetween(first,start)
  const end=week?7:daysBetween(shiftMonth(first,1),start)
  const days=range(week?7:Math.ceil(end/7)*7).map(i=>{
    const d=addDays(start,i)
    if(i<offset||i>=end)return mini?'<span></span>':btn('jump',day(d).getDate(),d,'outside',shortDate(d,true))
    return dayMarks(s,d,byDay.get(d)||[],mini,week)
  }).join('')
  return `${week?'':`<div class="weekdays">${weekdays.map(d=>`<span>${d}</span>`).join('')}</div>`}
    <div class="${mini?'mini-body':week?'cells as-week':'cells'}">${days}</div>`
}
function calendar(s){
  const visible=s.filteredEvents.filter(v=>!v.hidden)
  const byDay=indexByDate([...visible,...s.filteredTasks.filter(v=>!v.hidden)])
  const current=s.period!=='year'?grid(s,s.date,byDay,s.period):
    `<div class="year">${months.map((label,i)=>{
      const date=shiftMonth(yearStart(s.date),i)
      return `<section class="mini">${btn('zoom',label+icon('next',14),date,'month-name')}${grid(s,date,byDay,'year')}</section>`
    }).join('')}</div>`
  return `${current}<div class="legend"><span><i></i>Выполнено</span><span><i></i>В планах</span><span><i></i>Есть запись</span></div>
    ${dayDetail(s,s.date,false)}`
}
export function eventRow(e){
  return btn('event',`${mark(e)}<span class="row-text"><b>${esc(e.title)}</b>${e.hidden?'<small>Значок скрыт</small>':''}${e.memo?`<small>${esc(e.memo)}</small>`:''}</span>${e.star?icon('star',16):''}${icon('pen',15)}`,e.id,'entry')
}
export function dayDetail(s,date,full){
  const events=s.events.filter(v=>v.date===date)
  const tasks=s.tasks.filter(v=>v.date===date)
  const note=s.notes.get(date)
  return `<section class="day-detail">
    <div class="section-head"><h2>${icon('book')} ${full?'Дневник':shortDate(date)}</h2>${btn('note',icon('pen',15)+(note?'Изменить':'Записать день'),date,'link')}</div>
    ${note?`<p class="note-text">${note.star?'★ ':''}${esc(note.text)}</p>`:!events.length&&!tasks.length?empty('Здесь появятся записи и дела за этот день.'):''}
    ${events.map(eventRow).join('')}${tasks.map(taskRow).join('')}
    ${full?`<div class="actions">${date<=s.now?btn('new-event',icon('plus')+'Занятие',date,'light'):''}${btn('new-task',icon('plus')+'Задача',date,'light')}</div>`:''}</section>`
}
function taskRow(task){
  const n=daysBetween(task.date,today())
  const when=n===0?'Сегодня':n===1?'Завтра':n<0?'Просрочено на '+dayText(-n):shortDate(task.date,yearStart(task.date)!==yearStart(today()))
  return `<div class="task ${n<=1?'due':''}" style="--heat:${urgency(task.date).toFixed(2)}%">
    ${btn('done',icon('check',15),task.id,'complete','Готово · '+task.title)}
    ${btn('task',`${mark(task)}<span class="row-text"><b>${esc(task.title)}</b><small>${when} ${task.mode!=='once'?icon('repeat',13):''}</small></span>`,task.id,'task-main',task.title+' · '+shortDate(task.date,true))}
    ${btn('focus',icon('eye',16),task.type,'square','Выделить этот тип в календаре')}</div>`
}
function metrics(s){
  const rows=totals(s.events,s.date)
  const active=s.stats?'year':s.period
  const values=arr=>arr.map((n,i)=>`<span class="value ${periodNames[i][0]===active?'current':''}">${n}</span>`).join('')
  return `<div class="metrics"><div class="activity head"><span>Выполнено</span>${values(['Нед.','Мес.','Год'])}<span></span></div>
    ${s.types.filter(t=>matches(t,s.group)).map(t=>`<div class="type-row">
      ${btn('focus',`<span class="label">${mark(t)}${esc(t.name)}</span>${values(rows.get(t.id)||[0,0,0])}`,t.id,'activity','',`style="--tone:${tone(t.color)}" aria-pressed="${s.filter===t.id}"`)}
      ${btn('type',icon('more'),t.id,'square','Изменить · '+t.name)}</div>`).join('')}
    ${btn('type',icon('plus',16)+'Новое занятие','','link')}</div>`
}
function sidebar(s){
  const isList=s.tab==='tasks'&&!s.stats
  const content=isList?
    `<div class="upcoming">${s.filteredTasks.map(taskRow).join('')||empty('В этой группе нет предстоящих задач.')}</div>
    ${btn('new-task',icon('plus')+'Добавить задачу',s.date,'link')}`:metrics(s)
  return `<aside>${s.stats?'<h2>По занятиям</h2>':tabs('tab',[['types','Занятия'],['tasks',`Задачи <small>${s.filteredTasks.length}</small>`]],s.tab)}
    ${content}${!isList?`<p class="hint">Выбери занятие, чтобы выделить все его даты. В числах учтены и скрытые значки.</p>`:''}
    ${!s.stats&&!isList&&s.filteredTasks.length?`<div class="up-next"><h3>Ближайшие дела</h3>${s.filteredTasks.slice(0,3).map(taskRow).join('')}${btn('tab','Все задачи '+icon('next',14),'tasks','link')}</div>`:''}
    </aside>`
}
function report(s){
  const y=s.date.slice(0,4),start=yearStart(s.date),end=shiftMonth(start,12)
  const entries=s.filteredEvents.filter(e=>e.date.startsWith(y)&&(!s.filter||e.type===s.filter))
  const byDay=indexByDate(entries),maxDay=Math.max(1,...Array.from(byDay.values(),a=>a.length))
  const monthly=range(12).map(i=>entries.filter(e=>Number(e.date.slice(5,7))===i+1).length)
  const activeMonths=monthly.filter(Boolean).length,maxMonth=Math.max(...monthly)
  const peaks=months.filter((_,i)=>monthly[i]===maxMonth).map(month=>month.toLowerCase())
  const since=monday(start)
  const days=range(daysBetween(end,since)).map(i=>{
    const date=addDays(since,i)
    if(date<start)return '<i></i>'
    const count=byDay.get(date)?.length||0
    return btn('day','',date,'heat-cell',shortDate(date)+' · '+countText(count),`style="--level:${count?20+80*count/maxDay:0}%"`)
  }).join('')
  const favorites=[...entries.filter(e=>e.star),...(s.filter?[]:Array.from(s.notes.values()).filter(n=>n.star&&n.id.startsWith(y)).map(n=>({date:n.id,note:n.text})))]
    .sort((a,b)=>a.date.localeCompare(b.date))
  const unique=[...byDay.keys()].sort()
  const span=unique.length>1?daysBetween(unique.at(-1),unique[0])/(unique.length-1):0
  return `<section class="report">
    <h2>Итоги года</h2>
    <div class="summary"><div><strong>${entries.length}</strong>выполнено</div><div><strong>${byDay.size}</strong>${word(byDay.size,'активный день','активных дня','активных дней')}</div><div><strong>${activeMonths}</strong>${word(activeMonths,'месяц','месяца','месяцев')} с занятиями</div></div>
    ${maxMonth?`<p>Пик активности — ${peaks.join(', ')} (${peaks.length>1?'по ':''}${countText(maxMonth)}).${span?` Средний интервал между активными днями — ${span.toLocaleString('ru-RU',{maximumFractionDigits:1})} дн.`:''}</p>`:empty('Отметь первое занятие, чтобы увидеть свои итоги.')}
    <div class="bars">${monthly.map((n,i)=>btn('zoom',`<b>${n}</b><i style="height:${n*112/(maxMonth||1)}px"></i><small>${months[i].slice(0,3)}</small>`,y+'-'+pad(i+1)+'-01','bar',months[i]+' · '+countText(n))).join('')}</div>
    <h2>Карта активности</h2><div class="map-scroll"><div class="heatmap">${days}</div></div>
    <div class="scale">Январь <span>Меньше <i></i><i></i><i></i><i></i> Больше</span> Декабрь</div>
    <h2>${icon('star')} Избранные события</h2>
    ${favorites.map(e=>btn('day',`<span>${shortDate(e.date)}</span>${e.note?icon('book'):mark(e)}<strong>${esc(e.note||e.title)}</strong>`,e.date,'favorite')).join('')||empty('Отметь звёздочкой событие или запись дня, чтобы сохранить её здесь.')}
    </section>`
}
export function render(s){
  const focus=s.byType.get(s.filter)
  s.filteredEvents=s.events.filter(e=>matches(s.byType.get(e.type),s.group))
  s.filteredTasks=s.tasks.filter(e=>matches(s.byType.get(e.type),s.group))
  return `<main style="--focus:${focus?tone(focus.color):'var(--accent)'}">${controls(s)}
    ${focus?btn('focus',mark(focus)+esc(focus.name)+icon('close',16),focus.id,'focus-label','Снять выделение'):''}
    <div class="layout"><div class="main">${s.stats?report(s):calendar(s)}</div>${sidebar(s)}</div></main>`
}
