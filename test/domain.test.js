import test from 'node:test'
import assert from 'node:assert/strict'
import {advance,agenda,completion,totals,urgency,schedule,addDays,daysBetween,monday} from '../web/domain.js'
const task={id:'a',title:'Тренировка',type:'sport',date:'2024-03-10',interval:14,unit:'day',mode:'auto'}
test('the last actual date moves only one upcoming occurrence',()=>{
  const [first]=agenda([task],[])
  const done=completion(first,'2024-03-12')
  const [second]=agenda([task],[done])
  assert.equal(second.date,'2024-03-26')
  const changed=agenda([task],[{...done,date:'2024-03-11'}])
  assert.equal(changed.length,1)
  assert.equal(changed[0].date,'2024-03-25')
  assert.equal(second.occurrence,changed[0].occurrence)
  const latest=completion(second,'2024-03-29')
  assert.equal(agenda([task],[latest,done])[0].date,'2024-04-12')
})
test('manual extension and one-off tasks do not renew without agreement',()=>{
  for(const mode of ['once','ask']){
    const [item]=agenda([{...task,mode}],[])
    assert.deepEqual(agenda([task],[completion(item,'2024-03-12')]),[])
    assert.equal(agenda([task],[completion(item,'2024-03-12',{renew:true})]).length,mode==='ask'?1:0)
  }
})
test('local dates, leap years and month lengths',()=>{
  assert.equal(monday('2025-01-01'),'2024-12-30')
  assert.equal(advance('2024-01-31',1,'month'),'2024-02-29')
  assert.equal(advance('2024-02-29',1,'week'),'2024-03-07')
  assert.equal(addDays('2024-03-31',1),'2024-04-01')
  assert.equal(daysBetween('2024-03-31','2024-03-30'),1)
})
test('hidden and repeated activities count by occurrence, not by day',()=>{
  const events=['2024-12-31','2025-01-01','2025-01-01','2025-04-01'].map(date=>({date,type:'game',hidden:true}))
  assert.deepEqual(totals(events,'2025-01-01').get('game'),[3,2,3])
})
test('red tint starts the day before, intensifies daily, including overdue',()=>{
  const values=[-2,-1,0,1,2,10].map(n=>urgency(task.date,addDays(task.date,n)))
  assert.equal(values[0],0)
  assert.ok(values.every((v,i)=>!i||v>values[i-1]))
})
test('local notification preferences never alter the task or the other device',()=>{
  const tasks=agenda([task],[])
  const now=new Date('2024-03-08T12:00:00').getTime()
  const android=schedule(tasks,{a:{enabled:true,time:'08:15',days:1}},now)
  assert.equal(android[0].at,new Date('2024-03-09T08:15:00').getTime())
  assert.equal(schedule(tasks,{},now).length,0)
  assert.equal(schedule(tasks,{a:{enabled:true,time:'08:15',days:1}},android[0].at).length,0)
})
test('notification reconciliation includes due active occurrences and omits completed or invalid ones',()=>{
  const past={...task,id:'past',date:'1950-01-01'}
  const prefs={a:{enabled:true,time:'08:15',days:1},past:{enabled:true,time:'08:15'}}
  const tasks=agenda([task,past],[])
  const current=tasks.find(item=>item.id==='a')
  const at=new Date('2024-03-09T08:15:00').getTime()
  assert.deepEqual(schedule(tasks,prefs,at),[])
  assert.deepEqual(schedule(tasks,prefs,-Infinity),[{id:current.occurrence,title:task.title,at}])
  const oneOff={...task,mode:'once'}
  const [pending]=agenda([oneOff],[])
  const completed=agenda([oneOff],[completion(pending,'2024-03-09')])
  assert.deepEqual(schedule(completed,prefs,-Infinity),[])
})
