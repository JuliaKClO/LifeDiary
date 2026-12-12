const windows=globalThis.chrome?.webview
const android=globalThis.LifeHost
const pending=new Map()
export const installed=!!(windows||android)
function receive(answer){
  const item=pending.get(answer?.id)
  if(!item)return
  pending.delete(answer.id)
  clearTimeout(item.timer)
  if(answer.ok)item.resolve(answer.value)
  else item.reject(new Error(answer.error||'Не удалось выполнить операцию.'))
}
if(windows)windows.addEventListener('message',e=>receive(e.data))
if(android)globalThis.onLifeMessage=receive
export function native(op,args={}){
  if(!installed){
    if(op==='info')return Promise.resolve({platform:'preview',notifications:false})
    if(op==='disk.status')return Promise.resolve(false)
    if(op==='vault.get')return Promise.resolve(null)
    if(op==='notifications.replace'&&!args.items.length)return Promise.resolve(0)
    return Promise.reject(new Error('Для этой функции открой установленное приложение.'))
  }
  return new Promise((resolve,reject)=>{
    const id=crypto.randomUUID()
    const timer=setTimeout(()=>{
      pending.delete(id)
      reject(new Error('Устройство не ответило. Попробуй ещё раз.'))
    },120000)
    pending.set(id,{resolve,reject,timer})
    try{
      if(windows)windows.postMessage({id,op,args})
      else android.postMessage(JSON.stringify({id,op,args}))
    }catch(error){pending.delete(id);clearTimeout(timer);reject(error)}
  })
}
