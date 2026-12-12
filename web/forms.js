import {today,shortDate,matches} from './domain.js'
import {btn,icon,mark,esc,tone,option,check,catalog,colors} from './ui.js'

export const dialog=document.querySelector('#dialog')
let callback,working=false
export function modal(title,body,save,submit='Сохранить',left=''){
  callback=save
  dialog.innerHTML=`<form autocomplete="off">
    <div class="modal-head"><h2 id="modal-title">${esc(title)}</h2>${btn('close',icon('close'),'','square','Закрыть')}</div>
    <div class="modal-content">${body}<p class="error" role="alert" hidden></p></div>
    ${save?`<footer>${left}${btn('close','Отмена','','light')}<button class="primary" type="submit">${esc(submit)}</button></footer>`:''}
    </form>`
  if(!dialog.open)dialog.showModal()
  dialog.scrollTop=0
  dialog.querySelector('[autofocus]')?.focus()
}
export function formError(error){
  const area=dialog.querySelector('.error')
  if(!area)return
  area.textContent=error.message||String(error)
  area.hidden=false
  area.scrollIntoView({block:'nearest'})
}
dialog.addEventListener('submit',async e=>{
  e.preventDefault()
  const form=e.target
  if(working||!callback)return
  working=true
  try{
    form.querySelector('[type=submit]').disabled=true
    await callback(Object.fromEntries(new FormData(form)),form)
    if(form.isConnected)dialog.close()
  }catch(error){formError(error)}
  finally{working=false;if(form.isConnected)form.querySelector('[type=submit]').disabled=false}
})
dialog.addEventListener('close',()=>{if(!dialog.open){dialog.replaceChildren();callback=null}})
dialog.addEventListener('cancel',e=>{if(working)e.preventDefault()})
export const dateField=(title,date,name='date',max='')=>`<label>${title}<input type="date" name="${name}" min="1000-01-01" max="${max||'9998-12-31'}" value="${esc(date)}" required></label>`
export const textField=(title,name,value='',placeholder='',autofocus=false)=>`<label>${title}<input type="text" name="${name}" value="${esc(value)}" placeholder="${esc(placeholder)}" maxlength="160" ${autofocus?'autofocus':''}></label>`
const memoField=(label,name,value,placeholder)=>`<label>${label}<textarea name="${name}" maxlength="50000" rows="${name==='text'?8:2}" placeholder="${placeholder}" ${name==='text'?'autofocus':''}>${esc(value)}</textarea></label>`
const starCheck=value=>check('star',icon('star',16)+' В избранное для итогов года',value)
const trash=(kind,id)=>btn('delete','Удалить',id,'danger','',`data-kind="${kind}"`)
const choice=(action,symbol,title,caption,id)=>btn(action,icon(symbol,22)+`<span class="row-text"><b>${title}</b><small>${caption}</small></span>`+icon('next'),id,'choice')
export function addMenu(date){
  const past=date<=today()
  modal('Добавить',`${choice('new-event','dumbbell','Занятие','Отметить то, что уже сделано',past?date:today())}
    ${choice('new-task','calendar','Задача','Запланировать дело и напоминание',date)}
    ${choice('note','book','Запись в дневнике','Описать день · '+shortDate(date),date)}`)
}
export function noteForm(date,note,save){
  modal(shortDate(date,true),memoField('Запись дня','text',note?.text,'Что сегодня запомнилось?')+starCheck(note?.star),save,'Сохранить',note?trash('note',date):'')
}
function picker(item){
  return `<details class="picker"><summary>${mark(item)} Значок и цвет ${icon('next',16)}</summary>
    <div class="icon-list">${Object.entries(catalog).map(([key,label])=>`<label title="${label}"><input type="radio" name="icon" value="${key}" ${key===item.icon?'checked':''} aria-label="${label}">${icon(key,20)}</label>`).join('')}</div>
    <div class="colors">${colors.map(c=>btn('color','',c,'swatch','Цвет '+c,`style="--tone:${c}"`)).join('')}<label>Свой цвет<input type="color" name="color" value="${tone(item.color)}"></label></div></details>`
}
export function updatePicker(form,item){
  if(item){
    form.elements.icon.value=item.icon
    form.elements.color.value=tone(item.color)
    if(form.elements.title)form.elements.title.placeholder=item.name
  }
  form.querySelector('.picker .mark').outerHTML=mark({icon:form.elements.icon.value,color:form.elements.color.value})
}
function taskSettings(task,pref,platform){
  const mode=task?.mode||'once'
  return `<label>Повторение<select name="mode">
    ${option('once','Разовая задача',mode)}${option('ask','С напоминанием о продлении',mode)}${option('auto','Регулярная',mode)}</select></label>
    <div class="repeat-settings" ${mode==='once'?'hidden':''}>
      <div class="pair"><label>Интервал<input name="interval" type="number" value="${esc(task?.interval||14)}" min="1" max="3660" required></label>
      <label>Единица<select name="unit">${[['day','Дни'],['week','Недели'],['month','Месяцы']].map(([v,t])=>option(v,t,task?.unit)).join('')}</select></label></div>
      <p class="hint">Отсчёт от даты выполнения. В календаре будет только ближайший повтор.</p></div>
    ${platform==='preview'?'<p class="hint">Напоминания доступны в приложении на ПК и телефоне.</p>':
    `${check('notify','Напомнить на этом '+(platform==='android'?'телефоне':'ПК'),pref?.enabled)}
    <div class="pair notify-settings" ${pref?.enabled?'':'hidden'}>
      <label>За сколько дней<input type="number" name="days" value="${esc(pref?.days??0)}" min="0" max="365" required></label>
      <label>Время<input type="time" name="time" value="${esc(pref?.time||'09:00')}" required></label></div>`}`
}
export function activityForm(s,kind,old,date,save){
  const isTask=kind==='task'
  const type=s.byType.get(old?.type||s.filter)||s.types.find(t=>matches(t,s.group))||s.types[0]
  const item=old||type
  const label=isTask?(old?'Задача':'Новая задача'):(old?'Занятие':'Отметить занятие')
  const options=s.types.map(t=>option(t.id,t.name,type.id)).join('')
  modal(label,`<div class="pair"><label>Тип занятия<select name="type">${options}</select></label>
    ${dateField(isTask?'Срок':'Дата выполнения',date,'date',isTask?'':today())}</div>
    ${textField('Название','title',old?.title,type.name,true)}
    ${picker(item)}
    ${isTask?taskSettings(old,s.prefs[old?.id],s.device.platform):''}
    ${memoField('Заметка','memo',old?.memo,'Подробности, если нужны')}
    ${check('visible','Показать значок в календаре',!old?.hidden)}${starCheck(old?.star)}
    ${old&&isTask?btn('complete-date',icon('check')+'Отметить выполнение…',old.id,'light'):''}`,
    save,old?'Сохранить':isTask?'Создать задачу':'Отметить',old?trash(kind,old.id):'')
}
export function groupMenu(s){
  modal('Группы и занятия',`<p class="hint">Одно занятие можно добавить в несколько групп.</p>
    ${s.groups.map(g=>btn('group-edit',icon('layers')+`<b>${esc(g.name)}</b>`+icon('pen',16),g.id,'entry')).join('')}
    ${btn('group-edit',icon('plus')+'Создать группу','','link')}
    <h3>Типы занятий</h3>${s.types.map(t=>btn('type',mark(t)+`<b>${esc(t.name)}</b>`+icon('pen',16),t.id,'entry')).join('')}
    ${btn('type',icon('plus')+'Новый тип','','link')}`)
}
export function groupForm(s,group,save){
  modal(group?'Изменить группу':'Создать группу',`${textField('Название','name',group?.name,'Например, Спорт',true)}
    <h3>Что входит в группу</h3><div class="checks">${s.types.map(t=>check('type-'+t.id,mark(t)+esc(t.name),!!group&&matches(t,group.id))).join('')}</div>`,save)
}
export function typeForm(s,type,save){
  const item=type||{icon:'heart',color:'#c13d67',groups:[s.group==='all'?'life':s.group]}
  modal(type?'Изменить тип занятия':'Новый тип занятия',`${textField('Название','name',type?.name,'Например, Прогулки',true)}
    ${picker(item)}<h3>В каких группах показывать</h3>
    ${s.groups.map(g=>check('group-'+g.id,esc(g.name),item.groups.includes(g.id))).join('')}
    <p class="hint">Цвет и значок будут использоваться для новых отметок этого типа.</p>`,save)
}
