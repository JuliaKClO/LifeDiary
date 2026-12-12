// Trusted inline paths only. User text and identifiers are escaped at output.
const paths={
  book:'M12 6C8 3 4 4 2 4v15c4-1 7-1 10 1 3-2 6-2 10-1V4c-2 0-6-1-10 2v14',
  dumbbell:'M8 2l3 3-6 6-3-3zM19 13l3 3-6 6-3-3zM8 8l8 8',
  users:'M3 20v-2a5 5 0 0 1 5-5h3a5 5 0 0 1 5 5v2M13 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0M16 4a3.5 3.5 0 0 1 0 7m2 3q4 1 4 6',
  gamepad:'M7 6h10q4 0 5 11c0 3-3 3-5 0l-2-2H9l-2 2c-2 3-5 3-5 0Q3 6 7 6M6 11h4m-2-2v4m7-1h.1M18 10h.1',
  briefcase:'M4 7h16q2 0 2 2v9q0 2-2 2H4q-2 0-2-2V9q0-2 2-2M8 7V4h8v3M2 11q10 5 20 0M12 12v3',
  star:'m12 2 3 6.4 7 1-5 5 1.2 7L12 18l-6.2 3.4 1.2-7-5-5 7-1z',
  eye:'M2 12Q12-4 22 12 12 28 2 12M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  droplets:'M8 3Q6 8 3 11a6 6 0 1 0 10 0Q10 7 8 3M14 8l3-6q1 4 4 7a4 4 0 0 1-4 6',
  cat:'M4 11 3 3l6 3a14 14 0 0 1 6 0l6-3-1 8c5 13-21 13-16 0M8 12h.2M16 12h.2M11 15l1 1 1-1',
  home:'M2 11 12 2l10 9M5 9v12h5v-7h4v7h5V9',
  circle:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0',
  heart:'M12 21 3 12C-2 5 7 0 12 7c5-7 14-2 9 5z',
  leaf:'M4 17C0 3 13 7 21 3c1 12-4 21-15 16M3 22l12-12',
  music:'M9 17V5l12-2v12M9 17a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0M21 15a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0',
  cup:'M4 8h13v6q0 5-5 5H9q-5 0-5-5zM17 9h2q5 3-2 5M7 3v2m4-2v2m4-2v2',
  moon:'M21 14A9 9 0 0 1 10 3a9 9 0 1 0 11 11',
  sun:'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1',
  mountain:'M2 20 10 4l8 16zM14 12l3-5 5 13h-4M7 10l3 2 3-2',
  plane:'m2 15 8-5-5-6 2-1 8 5 4-2c4-2 5 2 2 4l-5 3-2 9-2-1-1-7-5 3-2 2z',
  cake:'M3 21V11h18v10zM3 15q3 4 6 0 3 4 6 0 3 4 6 0M7 11V7m5 4V7m5 4V7M12 3v1',
  gift:'M3 8h18v5H3zM5 13v8h14v-8M12 8v13M12 8C1 8 7-3 12 8 17-3 23 8 12 8',
  camera:'M3 7h4l2-3h6l2 3h4v13H3zM16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  film:'M3 4h18v16H3zM7 4v16M17 4v16M3 9h4m10 0h4M3 15h4m10 0h4M7 12h10',
  bag:'M4 7h16l1 14H3zM8 10V6a4 4 0 0 1 8 0v4',
  pill:'M4 13 13 4a5 5 0 0 1 7 7l-9 9a5 5 0 0 1-7-7M8 9l7 7',
  pulse:'M2 12h5L10 3l4 18 3-9h5',
  food:'M4 3v6q0 4 6 0V3M7 3v18M19 3q-5 1-5 10h5M19 3v18',
  pen:'m4 15 12-12 5 5L9 20l-6 1zM14 5l5 5',
  flame:'M12 2c0 7-6 7-5 12l-3-3c-3 14 19 14 16 0l-2 2c0-5-3-9-6-11',
  bike:'M10 16a4 4 0 1 1-8 0 4 4 0 1 1 8 0M22 16a4 4 0 1 1-8 0 4 4 0 1 1 8 0M6 16l4-8h5M8 5h4M18 16 14 4h4',
  garden:'M12 21V11M12 16Q12 8 3 9q0 7 9 7M12 12Q12 3 21 3q0 9-9 9',
  pin:'M12 22S4 14 4 9a8 8 0 0 1 16 0c0 5-8 13-8 13M15 9a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  clock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 6v6l4 2',
  plus:'M12 5v14M5 12h14', close:'M6 6l12 12M6 18 18 6',prev:'m15 6-6 6 6 6',next:'m9 6 6 6-6 6',
  calendar:'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2M8 3v4m8-4v4M3 10h18M8 15h.1M12 15h.1',
  stats:'M4 20V10m8 10V4m8 16v-7',check:'m4 12 5 5L20 6',
  sliders:'M3 7h5m5 0h8M3 17h9m5 0h4M13 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M17 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
  repeat:'M3 11V9q0-4 4-4h13m-4-3 4 3-4 3M21 13v2q0 4-4 4H4m4-3-4 3 4 3',
  layers:'M2 8l10-5 10 5-10 5zM2 12l10 5 10-5M2 16l10 5 10-5',
  cloud:'M7 19a5 5 0 0 1-1-10 7 7 0 0 1 13 2 4 4 0 1 1-1 8z',
  more:'M5 12h.2M12 12h.2M19 12h.2',
  list:'M4 6h.1M9 6h11M4 12h.1M9 12h11M4 18h.1M9 18h11',
  palette:'M12 2C6 2 2 6 2 12s4 10 10 10c2 0 3-1 2-3-1-2 0-3 2-3h2c3 0 4-2 4-5 0-5-5-9-10-9ZM7 13h.1M9 8h.1M14 6.7h.1M18 10h.1',
  monitor:'M4 4h16q2 0 2 2v10H2V6q0-2 2-2M12 16v4m-5 0h10',
  reset:'M4 5v6h6M4 11a8 8 0 1 1 2 7',
  compare:'M12 3v18M9 5H4v14h5m6-14h5v14h-5'
}
export const catalog={
  book:'Книга',dumbbell:'Гантель',users:'Люди',gamepad:'Геймпад',briefcase:'Портфель',
  star:'Звезда',eye:'Глаз',droplets:'Капли воды',cat:'Кошка',home:'Дом',
  circle:'Круг',heart:'Сердце',leaf:'Лист',music:'Музыка',cup:'Чашка',
  moon:'Луна',sun:'Солнце',mountain:'Горы',plane:'Самолёт',cake:'Торт',
  gift:'Подарок',camera:'Фотоаппарат',film:'Кино',bag:'Сумка',pill:'Таблетка',
  pulse:'Пульс',food:'Еда',pen:'Карандаш',flame:'Огонь',bike:'Велосипед',
  garden:'Росток',pin:'Метка на карте'
}
export const colors=['#c24b25','#c13d67','#a7630a','#257947','#087865','#137e94','#2766b0','#5747bd','#9742ae','#596679']
export const esc = value => String(value??'').replace(/[<>"'&]/g,c=>({'<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;','&':'&amp;'})[c])
export const tone = color=>/^#[0-9a-f]{6}$/i.test(color)?color:'#5747bd'
export const icon = (id,size=18)=>`<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${Object.hasOwn(paths,id)?paths[id]:paths.circle}"/></svg>`
export const mark = (item,extra='')=>`<span class="mark ${extra}" style="--tone:${tone(item.color)}" title="${esc(item.title||item.name)}">${icon(item.icon)}</span>`
export const btn = (action,label,id='',cls='',title='',attrs='')=>`<button type="button" class="${cls}" data-action="${action}" data-id="${esc(id)}" ${title?`aria-label="${esc(title)}" title="${esc(title)}"`:''} ${attrs}>${label}</button>`
export const option = (id,label,value)=>`<option value="${esc(id)}" ${id===value?'selected':''}>${esc(label)}</option>`
export const check = (name,label,on=false)=>`<label class="check"><input type="checkbox" name="${esc(name)}" ${on?'checked':''}>${label}</label>`
export const tabs = (action,list,value)=>`<div class="tabs">${list.map(([id,label])=>btn(action,label,id,'','',`aria-pressed="${id===value}"`)).join('')}</div>`
export const range = n=>Array.from({length:n},(_,i)=>i)
export const empty = text=>`<p class="muted">${text}</p>`
