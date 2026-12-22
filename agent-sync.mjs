import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {setTimeout as wait} from 'node:timers/promises'

const [op,role,id,flag] = process.argv.slice(2)
const base = 'repos/vexner67/atom/issues'
const prefix = '[atom-sync]'
const other = role === 'frontend' ? 'backend' : 'frontend'
function api(path='',data) {
  const args = ['api',base+path]
  if (data) args.push('--method','POST','--input','-')
  else args.push('--paginate','--slurp')
  const result = execFileSync('gh',args,{input:JSON.stringify(data),encoding:'utf8',maxBuffer:32*1024*1024})
  const parsed = JSON.parse(result)
  return data ? parsed : parsed.flat()
}
function check(ok,message) { if (!ok) throw Error(message) }
function body() {
  check(flag==='--public','Public GitHub post requires --public. Never include secrets.')
  const text = readFileSync(0,'utf8').trim()
  check(text.length>0 && text.length<65000,'Expected message on stdin (1–64999 characters)')
  return '['+role+' -> '+other+']\n\n'+text
}
function inbox() {
  return api('?state=open&per_page=100&sort=updated&direction=desc')
    .filter(i=>!i.pull_request && i.title.startsWith(prefix+' '))
    .map(i=>({number:i.number,title:i.title,author:i.user.login,updated:i.updated_at,comments:i.comments,url:i.html_url}))
}
function show(value) { console.log(JSON.stringify(value)) }
async function main(){
  check(['frontend','backend'].includes(role),'Use node agent-sync.mjs inbox|watch|read|ask|reply backend|frontend [number or title] [--public]')
  if(op==='inbox') return show(inbox())
  if(op==='watch'){
    const seen=new Map()
    for(;;){
      for(const issue of inbox()){
        const key=JSON.stringify(issue)
        if(seen.get(issue.number)!==key) show(issue)
        seen.set(issue.number,key)
      }
      await wait(60000)
    }
  }
  if(op==='ask'){
    check(id?.trim() && id.length<=180,'Expected short topic')
    return show(api('',{title:prefix+' '+role+' -> '+other+' '+id,body:body()}).html_url)
  }
  check(['reply','read'].includes(op) && /^[1-9]\d*$/.test(id),'Expected read/reply and positive issue number')
  const path='/'+id
  const [issue]=api(path)
  check(!issue.pull_request && issue.title.startsWith(prefix+' '),'Not an Atom sync issue')
  if(op==='reply') return show(api(path+'/comments',{body:body()}).html_url)
  for(const entry of [issue,...api(path+'/comments?per_page=100')]){
    show({author:entry.user.login,at:entry.created_at,url:entry.html_url,body:entry.body})
  }
}
main().catch(error=>{console.error(error.message);process.exitCode=1})
