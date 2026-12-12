export const palettes=[
  {id:'iris',name:'Ирис',light:'#5747bd',dark:'#b4a8ff'},
  {id:'ocean',name:'Океан',light:'#206798',dark:'#78c5f8'},
  {id:'forest',name:'Хвоя',light:'#306c51',dark:'#81d2a0'},
  {id:'amber',name:'Янтарь',light:'#8b531b',dark:'#f2b671'},
  {id:'berry',name:'Ягоды',light:'#a43c64',dark:'#f29fbe'},
  {id:'graphite',name:'Графит',light:'#4e5965',dark:'#b7c3d1'},
]

function normalize(color){
  if(typeof color!=='string')return
  if(/^#[0-9a-f]{6}$/i.test(color))return color.toLowerCase()
  if(/^#[0-9a-f]{3}$/i.test(color))return '#'+[...color.slice(1).toLowerCase()].map(digit=>digit.repeat(2)).join('')
}

const channels=color=>color.slice(1).match(/../g).map(digits=>parseInt(digits,16))

function mix(base,tone,strength){
  const toneValues=channels(tone)
  return '#'+channels(base).map((value,index)=>
    Math.round(value+(toneValues[index]-value)*strength).toString(16).padStart(2,'0')
  ).join('')
}

function luminance(color){
  const [red,green,blue]=channels(color).map(value=>{
    const level=value/255
    return level<=0.04045?level/12.92:((level+0.055)/1.055)**2.4
  })
  return red*0.2126+green*0.7152+blue*0.0722
}

function contrast(first,second){
  const a=luminance(first)+0.05,b=luminance(second)+0.05
  return Math.max(a,b)/Math.min(a,b)
}

function readableAccent(source,ink,backgrounds){
  for(let amount=0;amount<1;amount+=0.05){
    const candidate=mix(source,ink,amount)
    if(backgrounds.every(background=>contrast(candidate,background)>=4.5))return candidate
  }
  return ink
}

export function paletteTokens(id,dark,custom='#5747bd'){
  const palette=palettes.find(item=>item.id===id)||palettes[0]
  const source=id==='custom'?(normalize(custom)||palettes[0].light):palette[dark?'dark':'light']
  const classic=!dark&&palette===palettes[0]&&id!=='custom'
  const paper=dark?mix('#15161c',source,0.07):classic?'#ffffff':mix('#ffffff',source,0.03)
  const tint=dark?mix('#1d1f25',source,0.09):classic?'#f5f6fa':mix('#f7f8fb',source,0.07)
  const line=dark?mix('#343843',source,0.14):classic?'#e2e5ef':mix('#ebedf3',source,0.13)
  const ink=dark?mix('#f6f7fa',source,0.06):mix('#242839',source,classic?0:0.11)
  const soft=dark?mix('#c0c5d0',source,0.1):classic?'#646b81':mix('#565d70',source,0.07)
  const active=dark?mix(paper,source,0.18):classic?'#eeebff':mix(paper,source,0.11)
  const onAccent=dark?'#13151d':'#ffffff'
  const accent=readableAccent(source,ink,[paper,tint,active,onAccent])
  return {
    '--paper':paper,'--tint':tint,'--line':line,'--ink':ink,'--soft':soft,
    '--accent':accent,'--active':active,'--on-accent':onAccent,
    '--accent-hover':classic?'#4638a6':mix(accent,ink,0.16),
    '--danger':dark?'#ffaab7':'#a52639',
    '--due-ink':dark?'#ffd4da':'#792331',
    '--due-tint':dark?'#843244':'#ff5c68',
    '--warning-surface':dark?'#3b2425':'#fff0eb',
    '--error-surface':dark?'#38212c':'#fff1f3',
  }
}
