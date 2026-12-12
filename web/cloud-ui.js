import {btn,esc,icon,mark} from './ui.js'
import {modal,dialog,textField} from './forms.js'
import {installed} from './bridge.js'

const secretField=label=>`<label>${label}<input type="password" name="secret" autocomplete="off" spellcheck="false" required></label>`
const warning='Сохрани ключ восстановления отдельно от устройств. Если потеряешь ключ и все подключённые устройства, прочитать зашифрованные данные на Диске не получится.'
const button=(id,label,style='light')=>btn(id,label,'',style)
const labels={task:'Задача',event:'Занятие',note:'Запись дня',type:'Тип занятия',group:'Группа'}
function describe(value,s){
  if(!value)return 'Запись удалена'
  const details=[value.title||value.name,value.date,s.byType.get(value.type)?.name,
    value.text||value.memo,value.star?'★ Избранное':'',value.hidden?'Значок скрыт':'',
    value.mode?({auto:'Регулярная',ask:'С продлением',once:'Разовая'})[value.mode]:'',
    value.interval&&value.mode!=='once'?value.interval+' '+({day:'дн.',week:'нед.',month:'мес.'})[value.unit]:'',
    value.override?.date,value.continue?'Следующая дата · '+(value.nextDate||'по интервалу'):'',
    value.groups?.map(g=>s.groups.find(x=>x.id===g)?.name||g).join(', ')]
  return (value.icon?mark(value):'')+esc(details.filter(Boolean).join('\n'))
}
export function cloudControls(s,store,sync,refresh,toast){
  let timer,inFlight,lastError='',lastSync=localStorage.getItem('last-sync')||''
  function indicate(value){
    s.syncState=value
    const dot=document.querySelector('#sync-dot')
    if(dot)dot.className=value
  }
  async function exchange(){
    if(inFlight)return inFlight
    inFlight=(async()=>{
      try{
        const status=await sync.status()
        if(!status.enabled){indicate('');return}
        indicate('busy')
        const result=await sync.run()
        lastError=''
        lastSync=new Date().toLocaleString('ru-RU')
        localStorage.setItem('last-sync',lastSync)
        indicate('ok')
        if(result.downloaded)refresh()
      }catch(e){
        lastError=e.message
        indicate('failed')
        refresh()
        throw e
      }finally{inFlight=null}
    })()
    return inFlight
  }
  function queue(delay=900){
    if(!installed)return
    clearTimeout(timer)
    timer=setTimeout(()=>{
      if(dialog.open||inFlight){queue(2500);return}
      exchange().catch(()=>{})
    },delay)
  }
  async function settings(){
    const {connected,enabled,pairPending}=await sync.status()
    let content=`<h3>Яндекс Диск</h3><p>${enabled?'Обмен включён':connected?'Аккаунт подключён':'Дневник хранится на этом устройстве.'}</p>`
    if(!installed)content+='<p>Синхронизация и напоминания доступны в приложении Windows или Android.</p>'
    else if(!connected)content+=`<p class="hint">Для обмена нужен личный OAuth-токен с доступом к папке приложения. Используй один Client ID на обоих устройствах. Инструкция есть в README.</p>
      ${button('authorize','Получить токен через Яндекс')}${button('connect','Ввести OAuth-токен','primary')}`
    else if(!enabled)content+=`<p>${warning}</p>${button('enable','Включить синхронизацию','primary')}
      <h3>У меня уже есть дневник на Диске</h3>${button('restore','Ввести ключ восстановления')}
      ${button('begin-pair','Создать код подключения')}${pairPending?button('finish-pair','Проверить подтверждение'):''}`
    else content+=`<p class="hint">Данные шифруются до отправки. Обмен выполняется в открытом приложении при наличии связи.${lastSync?' Последний обмен · '+esc(lastSync):''}</p>
      ${lastError?`<p class="error">${esc(lastError)}</p>`:''}${button('sync','Синхронизировать сейчас','primary')}
      ${button('recovery','Показать ключ восстановления')}${button('confirm-pair','Подтвердить новое устройство')}`
    if(connected)content+=button('disconnect','Отключить Яндекс Диск','danger')
    if(s.conflicts.length)content+=button('conflicts','Сравнить версии · '+s.conflicts.length,'warning')
    content+=`<h3>Уведомления</h3><p class="hint">Настраиваются в каждой задаче отдельно. На этом устройстве ${s.device.notifications?'разрешены':'сейчас отключены'}. Время указывается по местным часам.</p>`
    modal('Настройки',content)
  }
  function conflicts(){
    const current=store.conflicts()[0]
    if(!current){dialog.close();toast('Все различия разобраны');return}
    const {kind,id,variants}=current
    const canMerge=kind==='note'||kind==='event'||kind==='task'
    const field=kind==='note'?'text':'memo'
    const text=variants.map(v=>v.value?.[field]).filter(Boolean).join('\n\n')
    const body=variants.map(({at,value,device},i)=>`<label class="variant"><span><input type="radio" name="pick" value="${i}" required> ${new Date(at).toLocaleString('ru-RU')} · ${esc(device.slice(0,6))}</span><span>${describe(value,s)}</span></label>`).join('')
    modal(labels[kind]||'Выбор версии',`<p>Оставь одну версию. Обе сохранены до выбора.</p>${body}
      ${canMerge&&text?`<label class="check"><input type="checkbox" name="merge">Свой текст для выбранной версии</label><textarea rows="5" name="merged" maxlength="50000">${esc(text)}</textarea>`:''}`,
      async f=>{
        const latest=store.conflicts().find(c=>c.id===id&&c.kind===kind)
        if(JSON.stringify(current)!==JSON.stringify(latest))throw new Error('Появились новые данные. Открой сравнение ещё раз.')
        const value=variants[Number(f.pick)].value
        if(f.merge){
          if(!value)throw new Error('Выбери версию с текстом.')
          value[field]=f.merged
        }
        await store.resolve(kind,id,value)
        refresh()
        queue()
        conflicts()
      },'Сохранить выбор')
  }
  async function reveal(){
    const key=await sync.recoveryKey()
    if(!key)throw new Error('Ключ восстановления недоступен.')
    modal('Ключ восстановления',`<p>${warning}</p><div class="secret">${esc(key)}</div>${button('settings','Готово','primary')}`)
  }
  async function handle(action){
    switch(action){
      case 'settings':return settings()
      case 'conflicts':return conflicts()
      case 'authorize':return modal('Авторизация в Яндексе',textField('OAuth Client ID','client')+'<p class="hint">После входа скопируй токен из браузера и введи его в приложении.</p>',
        async f=>{await sync.authorize(f.client);await handle('connect')},'Открыть Яндекс')
      case 'connect':return modal('Подключить Диск',secretField('Личный OAuth-токен'),async f=>{await sync.connect(f.secret);await settings()},'Подключить')
      case 'enable':await sync.enable();queue();return reveal()
      case 'recovery':return reveal()
      case 'restore':return modal('Восстановление',secretField('Ключ восстановления'),async f=>{await sync.restore(f.secret.trim());await exchange();await settings()},'Восстановить')
      case 'sync':await exchange();return settings()
      case 'begin-pair':{
        const code=await sync.beginPair()
        return modal('Код подключения',`<p>Открой настройки на подключённом устройстве и выбери «Подтвердить новое устройство». Перенеси туда этот код, затем проверь подтверждение здесь.</p>
          <div class="secret">${esc(code)}</div>${button('finish-pair','Проверить подтверждение','primary')}`)
      }
      case 'confirm-pair':return modal('Подтвердить устройство',secretField('Код с нового устройства')+'<p>Вводи только код со своего устройства. Оно получит доступ ко всему дневнику.</p>',
        async f=>{await sync.confirmPair(f.secret.trim());toast('Устройство подтверждено')},'Разрешить доступ')
      case 'finish-pair':{
        if(!await sync.finishPair())throw new Error('Подтверждение ещё не поступило.')
        await exchange()
        return settings()
      }
      case 'disconnect':return modal('Отключить Диск?','<p>Обмен остановится на этом устройстве. Локальный дневник, ключ и зашифрованные файлы на Диске сохранятся.</p>',
        async()=>{await sync.disconnect();indicate('');await settings()},'Отключить')
    }
  }
  return {queue,handle}
}
