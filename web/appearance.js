import {icon} from './ui.js'
import {palettes,paletteTokens} from './palettes.js'

const storageKey='life-diary.appearance.v1'
const defaults={design:'classic',palette:'iris',mode:'light',custom:palettes[0].light}
const designs=[
  ['classic','Классика','Привычный вид дневника с тонкими рамками'],
  ['journal','Журнал','Заголовки с засечками и линованная сетка'],
  ['compact','Компактный','Плотная таблица и небольшие отступы'],
  ['soft','Мягкий','Светотень, плавные углы и просторные ячейки']
]
const modes=[['light','Светлая','sun'],['dark','Тёмная','moon'],['system','Как в Windows','monitor']]

function loadAppearance(){
  try{
    const value=JSON.parse(localStorage.getItem(storageKey))
    if(designs.some(([id])=>id===value?.design)&&modes.some(([id])=>id===value.mode)
      &&(palettes.some(p=>p.id===value.palette)||value.palette==='custom')
      &&typeof value.custom==='string'&&/^#[a-f0-9]{6}$/i.test(value.custom)){
      return {design:value.design,palette:value.palette,mode:value.mode,custom:value.custom.toLowerCase()}
    }
  }catch{ /* Appearance is optional, even if the local setting cannot be read. */ }
  return {...defaults}
}

function thumbnail(id){
  const count=id==='compact'?16:12
  const cells=Array.from({length:count},()=>'<i></i>').join('')
  return `<span class="look-sample" aria-hidden="true">
    <span class="sample-head">Май<i></i><i></i></span>
    <span class="sample-body"><span>${cells}</span><span><i></i><i></i><i></i></span></span>
  </span>`
}
const radio=(name,id,title)=>`<input type="radio" name="look-${name}" value="${id}" aria-label="${title}">`
function panelMarkup(){
  return `<div class="look-shell">
    <div class="look-head">
      <div class="look-caption"><strong id="look-state" role="status"></strong><small id="look-description"></small></div>
      <div class="look-actions">
        <button type="button" data-look="reset" title="Примерить исходное оформление">${icon('reset',16)}Сбросить</button>
        <button type="button" data-look="compare" aria-pressed="false" title="Посмотреть сохранённый вариант">${icon('compare',16)}<span>Сравнить</span></button>
        <button type="button" data-look="cancel" class="light">Отмена</button>
        <button type="button" data-look="save" class="primary">Применить</button>
      </div>
      <button type="button" data-look="fold" aria-expanded="true" aria-controls="look-options">${icon('prev',17)}</button>
    </div>
    <div id="look-options">
      <fieldset class="look-designs" aria-label="Дизайн интерфейса">
        ${designs.map(([id,name,description])=>`<label class="look-card" data-sample="${id}" title="${description}">
          ${radio('design',id,name)}${thumbnail(id)}
          <span class="look-name">${name}${icon('check',15)}</span>
        </label>`).join('')}
      </fieldset>
      <div class="look-colors">
        <fieldset class="look-modes" aria-label="Тема оформления">
          ${modes.map(([id,name,symbol])=>`<label>${radio('mode',id,name)}${icon(symbol,16)}${name}</label>`).join('')}
        </fieldset>
        <div class="look-palette-title">Палитра <strong id="look-palette-name"></strong></div>
        <div class="look-palette-row">
          <fieldset class="look-palette" aria-label="Цветовая гамма">
            ${palettes.map(({id,name,light,dark})=>`<label title="${name}" style="--light:${light};--dark:${dark}">
              ${radio('palette',id,name)}<i></i>${icon('check',15)}
            </label>`).join('')}
            <label class="custom-swatch" title="Свой оттенок">${radio('palette','custom','Свой оттенок')}<i></i>${icon('check',15)}</label>
          </fieldset>
          <div class="look-custom">
            <input id="look-color" type="color" aria-label="Выбрать свой цвет" title="Выбрать свой цвет">
            <input id="look-hex" type="text" aria-label="Код цвета HEX" title="Свой цвет в формате #RRGGBB" maxlength="7" spellcheck="false" autocomplete="off">
          </div>
        </div>
      </div>
    </div>
    <p class="error" role="alert" hidden></p>
  </div>`
}

// This panel lives outside the replaceable calendar. Only Apply writes to disk.
export function createAppearance(panel,toast){
  const root=document.documentElement
  const system=window.matchMedia('(prefers-color-scheme: dark)')
  let saved=loadAppearance(),draft=null,comparing=false
  const find=selector=>panel.querySelector(selector)
  const trigger=()=>document.querySelector('[data-action="appearance"]')
  const control=id=>find(`[data-look="${id}"]`)
  const isOpen=()=>!panel.hidden
  const selected=()=>comparing||!draft?saved:draft
  function paint(){
    const value=selected()
    const dark=value.mode==='dark'||(value.mode==='system'&&system.matches)
    const tokens=paletteTokens(value.palette,dark,value.custom)
    root.dataset.design=value.design
    root.dataset.mode=dark?'dark':'light'
    root.dataset.palette=value.palette
    for(const [key,color] of Object.entries(tokens))root.style.setProperty(key,color)
  }
  function showError(text=''){
    const error=find('.error')
    error.hidden=!text
    error.textContent=text
  }
  function preview({editingHex=false}={}){
    paint()
    const value=selected()
    const name=palettes.find(p=>p.id===value.palette)?.name||'Свой цвет'
    const changed=Object.keys(defaults).some(key=>draft[key]!==saved[key])
    const design=designs.find(([id])=>id===value.design)[1]
    find('#look-state').textContent=comparing?'Сохранённый вариант':'Предпросмотр'
    find('#look-description').textContent=`${design} · ${name} · Только на этом ПК`
    find('#look-palette-name').textContent=name
    for(const input of panel.querySelectorAll('input[type="radio"]')){
      input.checked=value[input.name.slice(5)]===input.value
    }
    const custom=value.palette==='custom'?value.custom:palettes.find(p=>p.id===value.palette)[root.dataset.mode]
    find('.custom-swatch').style.setProperty('--custom',value.custom)
    find('#look-color').value=custom
    if(!editingHex)find('#look-hex').value=custom.toUpperCase()
    find('#look-hex').removeAttribute('aria-invalid')
    find('#look-options').inert=comparing
    control('save').disabled=!changed||comparing
    control('compare').disabled=!changed
    control('compare').setAttribute('aria-pressed',String(comparing))
    control('compare').querySelector('span').textContent=comparing?'К черновику':'Сравнить'
    control('compare').title=comparing?'Вернуть пробное оформление':'Посмотреть сохранённый вариант'
    showError()
  }
  function fold(collapsed){
    panel.classList.toggle('folded',collapsed)
    find('#look-options').hidden=collapsed
    const button=control('fold')
    button.setAttribute('aria-expanded',String(!collapsed))
    button.title=collapsed?'Развернуть настройки':'Свернуть настройки'
    button.setAttribute('aria-label',button.title)
  }
  function close(){
    comparing=false
    draft=null
    panel.hidden=true
    paint()
    trigger()?.setAttribute('aria-expanded','false')
    trigger()?.focus({preventScroll:true})
  }
  function toggle(){
    if(isOpen())return close()
    if(!panel.firstElementChild)panel.innerHTML=panelMarkup()
    draft={...saved}
    panel.hidden=false
    trigger()?.setAttribute('aria-expanded','true')
    fold(false)
    preview()
    find('[name="look-design"]:checked').focus({preventScroll:true})
    window.scrollTo(0,0)
  }
  panel.addEventListener('input',e=>{
    const input=e.target
    if(!draft||comparing)return
    if(input.type==='radio'){
      draft[input.name.slice(5)]=input.value
    }else if(input.id==='look-color'||input.id==='look-hex'){
      const hex=input.value.trim().replace(/^#/,'')
      if(!/^[a-f0-9]{6}$/i.test(hex)){
        input.setAttribute('aria-invalid','true')
        control('save').disabled=true
        control('compare').disabled=true
        showError('Введи шесть символов HEX, например #386B86.')
        return
      }
      draft.custom='#'+hex.toLowerCase()
      draft.palette='custom'
    }else return
    preview({editingHex:input.id==='look-hex'})
  })
  panel.addEventListener('click',e=>{
    const action=e.target.closest('button[data-look]')?.dataset.look
    if(!action||!draft)return
    switch(action){
      case 'fold':return fold(!find('#look-options').hidden)
      case 'cancel':return close()
      case 'compare':comparing=!comparing;return preview()
      case 'reset':comparing=false;draft={...defaults};return preview()
      case 'save':
        try{localStorage.setItem(storageKey,JSON.stringify(draft))}
        catch{return showError('Не удалось сохранить оформление на ПК. Попробуй ещё раз или отмени изменения.')}
        saved={...draft}
        close()
        toast('Оформление сохранено на этом ПК')
    }
  })
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&isOpen()&&!document.querySelector('dialog[open]')&&!e.defaultPrevented){
      e.preventDefault()
      close()
    }
  })
  system.addEventListener('change',()=>{
    const value=selected()
    if(value.mode!=='system')return
    paint()
    if(!isOpen()||value.palette==='custom')return
    const color=palettes.find(p=>p.id===value.palette)[root.dataset.mode]
    find('#look-color').value=color
    const hex=find('#look-hex')
    if(!hex.hasAttribute('aria-invalid'))hex.value=color.toUpperCase()
  })
  paint()
  return {toggle,isOpen}
}
