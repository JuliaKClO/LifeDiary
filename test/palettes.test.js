import test from 'node:test'
import assert from 'node:assert/strict'
import {palettes,paletteTokens} from '../web/palettes.js'

const hex=/^#[0-9a-f]{6}$/
const rgb=color=>color.slice(1).match(/../g).map(channel=>parseInt(channel,16))
const mix=(first,second,weight)=>{
  const end=rgb(second)
  return '#'+rgb(first).map((value,index)=>
    Math.round(value+(end[index]-value)*weight).toString(16).padStart(2,'0')
  ).join('')
}

function luminance(color){
  const weights=[0.2126,0.7152,0.0722]
  return rgb(color).reduce((total,channel,index)=>{
    const value=channel/255
    return total+weights[index]*(value<=0.04045?value/12.92:((value+0.055)/1.055)**2.4)
  },0)
}

function readable(foreground,background,description){
  const levels=[luminance(foreground),luminance(background)].sort((a,b)=>a-b)
  const ratio=(levels[1]+0.05)/(levels[0]+0.05)
  assert.ok(ratio>=4.5,`${description}: ${foreground} on ${background} yields ${ratio.toFixed(2)}:1`)
}

test('the six presets keep their names and recolor surfaces in both modes',()=>{
  assert.deepEqual(palettes.map(({id,name})=>[id,name]),[
    ['iris','Ирис'],['ocean','Океан'],['forest','Хвоя'],
    ['amber','Янтарь'],['berry','Ягоды'],['graphite','Графит'],
  ])
  for(const dark of [false,true]){
    const results=palettes.map(({id,light,dark:night})=>{
      const tokens=paletteTokens(id,dark)
      assert.equal(tokens['--accent'],dark?night:light)
      return tokens
    })
    for(const key of ['--paper','--tint','--line','--ink','--active']){
      assert.equal(new Set(results.map(tokens=>tokens[key])).size,palettes.length,key)
    }
  }
})

test('the original light preset keeps the classic colors',()=>{
  const tokens=paletteTokens('iris',false)
  const original={
    '--paper':'#ffffff','--tint':'#f5f6fa','--line':'#e2e5ef','--ink':'#242839',
    '--soft':'#646b81','--accent':'#5747bd','--active':'#eeebff','--accent-hover':'#4638a6',
    '--on-accent':'#ffffff','--danger':'#a52639','--due-tint':'#ff5c68',
  }
  for(const [key,value] of Object.entries(original))assert.equal(tokens[key],value,key)
})

test('preset and custom colors keep controls, text and overdue dates readable',()=>{
  const presets=palettes.map(({id})=>[id])
  const custom=['#fff','#000','#ababab','#5a5a5a','#ff0000','#00ff00','#0000ff','#ff00ff','#00ffff','#ffff00']
    .map(color=>['custom',color])
  for(const dark of [false,true]){
    for(const [id,color] of [...presets,...custom]){
      const tokens=paletteTokens(id,dark,color)
      const description=`${dark?'dark':'light'} ${color||id}`
      for(const token of Object.values(tokens))assert.match(token,hex,description)
      for(const surface of ['--paper','--tint','--active']){
        for(const foreground of ['--ink','--soft','--accent']){
          readable(tokens[foreground],tokens[surface],`${description} ${foreground}/${surface}`)
        }
      }
      for(const control of ['--accent','--accent-hover']){
        readable(tokens['--on-accent'],tokens[control],`${description} label on ${control}`)
      }
      for(const surface of ['--paper','--warning-surface','--error-surface']){
        readable(tokens['--danger'],tokens[surface],`${description} alert on ${surface}`)
      }
      for(const strength of [0.09,0.612]){
        const due=mix(tokens['--paper'],tokens['--due-tint'],strength)
        readable(tokens['--ink'],due,`${description} overdue title`)
        readable(tokens['--due-ink'],due,`${description} overdue date`)
      }
    }
  }
})

test('custom input normalizes valid hex and falls back safely',()=>{
  for(const dark of [false,true]){
    assert.deepEqual(paletteTokens('custom',dark,'#FfF'),paletteTokens('custom',dark,'#ffffff'))
    assert.deepEqual(paletteTokens('custom',dark,'#abc'),paletteTokens('custom',dark,'#aabbcc'))
    for(const invalid of ['red','bad','#12345g','var(--accent)',null]){
      assert.deepEqual(paletteTokens('custom',dark,invalid),paletteTokens('custom',dark,undefined))
    }
    assert.deepEqual(paletteTokens('missing',dark),paletteTokens('iris',dark))
  }
})
