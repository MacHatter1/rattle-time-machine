(() => {
  "use strict"
  const $ = id => document.getElementById(id)
  const report = JSON.parse($("data").textContent)
  const original = report.before
  const runs = report.runs
  const main = runs.filter(run=>run.role!=="control")
  const controls = runs.filter(run=>run.role==="control")
  const agents = main.length>0 && main.every(run=>run.role==="agent")
  const label = {same:"Matched",different:"Different",inconclusive:"Unresolved"}
  const fmt = value => Number(value).toLocaleString("en-US")
  const serial = value => typeof value==="string" ? value : JSON.stringify(value,null,2)
  const status = group => group.different>0?"different":group.inconclusive>0 || !group.checked?"inconclusive":"same"
  const total = (groups,key) => groups.reduce((sum,g)=>sum+g[key],0)
  const runRows = new Map()
  let currentRun
  function el(tag,cl,text) {
    const node = document.createElement(tag)
    if (cl) node.className=cl
    if (text!==undefined) node.textContent=String(text)
    return node
  }
  function button(text,cl,handler) {
    const btn=el("button",cl,text)
    btn.addEventListener("click",handler)
    return btn
  }
  function text(value) { return el("p","",serial(value)) }
  function title(value) { return el("h3","",value) }
  function count(dl,name,value,denominator) {
    const container=el("div"), dd=el("dd","",value)
    if (denominator!==undefined) dd.append(el("small",""," / "+denominator))
    container.append(el("dt","",name),dd)
    dl.append(container)
  }
  function badge(state) {
    const span=el("span","status "+state)
    span.append(el("i",state),label[state] || "Unknown")
    return span
  }
  function save(content,name,mime="text/plain") {
    const link=el("a")
    link.download=name
    link.href=URL.createObjectURL(new Blob([content],{type:mime+";charset=utf-8"}))
    link.click()
    setTimeout(()=>URL.revokeObjectURL(link.href),30000)
  }
  function copyButton(raw) {
    const action=button("Copy","copy",async()=>{
      try {
        await navigator.clipboard.writeText(raw)
        action.textContent="Copied"
        $("live").textContent="Copied to clipboard"
        setTimeout(()=>{action.textContent="Copy"},1900)
      } catch {
        const body=modal("Copy text")
        const input=el("textarea","replay-input")
        input.setAttribute("aria-label","Text to copy")
        input.readOnly=true
        input.value=raw
        body.append(text("The browser blocked automatic copying. Copy the selected text."),input)
        input.select()
      }
    })
    return action
  }
  function box(name,raw,cls="",copy=true) {
    const wrap=el("div","box "+cls)
    const top=el("div","code-title")
    top.append(el("span","",name))
    if (copy) top.append(copyButton(raw))
    const body=el("pre","",raw)
    if (raw.length>300 || raw.split("\n").length>14) body.tabIndex=0
    wrap.append(top,body)
    return wrap
  }
  function modal(name,cls="") {
    const dialog=$("dialog"),body=$("dialog-body")
    dialog.className=cls
    $("dialog-title").textContent=name
    body.replaceChildren()
    if (!dialog.open) dialog.showModal()
    body.scrollTop=0
    return body
  }
  function hashes() {
    const body=modal("File hashes")
    body.append(text("SHA-256 identifies the file bytes associated with this report. A matching hash alone cannot establish how a file was produced."))
    for (const file of [original,...main,...controls]) {
      const name=file===original?"Baseline":file.role==="control"?"Control":"Run"
      body.append(title(name+" · "+file.label),el("pre","",file.sha256))
    }
    if (report.study?.freeze) body.append(title("Study freeze"),el("pre","",report.study.freeze))
  }
  function method() {
    const body=modal("Method and limits")
    const study=report.study||{}
    body.append(title("Comparison"),text(study.method||report.subtitle))
    body.append(title("Baseline"),text(original.label),el("pre","",original.sha256))
    if (study.reference) body.append(title("Rattle reference"),text(study.reference))
    body.append(title("Reading the results"),
      text("Matched means the checked observations agreed and the suite completed. Different means at least one observed result changed. Unresolved means the run could not establish an answer for every planned input."),
      text("Each segment in a run represents one check group in suite order. Equal widths carry no information about group size. A gold underline means part of a group remains unresolved."),
      text("Exhaustive covers the stated finite domain. Sampled describes only the listed cases. The first difference follows the declared order and may not be the smallest possible input."))
    if (controls.length) body.append(title("Controls"),text("An unchanged baseline checks whether repeat runs agree. A deliberately changed baseline tests whether the comparison detects an edit. Controls are excluded from the run totals."))
    body.append(title("Limitations"),text(study.limits||"Agreement on the selected inputs cannot establish equivalence for all programs or environments. A changed output alone does not identify a regression."))
    if (study.prompt) body.append(title("Prompt"),el("pre","",serial(study.prompt)))
    if (study.freeze) body.append(title("Frozen study SHA-256"),el("pre","",study.freeze))
    body.append(title("Report data"),text("Save JSON to inspect the recorded inputs and observations. Replay commands are text only. Review source files and run trusted code in an appropriate environment."))
  }
  function showPatch(run) {
    const body=modal("Patch · "+run.label,"patch")
    const actions=el("div","tools")
    const name=run.id.replace(/[^a-zA-Z0-9_.-]/g,"_")+".patch"
    actions.append(button("Download patch","outline",()=>save(run.patch,name)),copyButton(run.patch))
    body.append(actions)
    const pre=el("pre","patch-text")
    pre.tabIndex=0
    for (const line of run.patch.split("\n")) {
      const css=line.startsWith("@@")?"patch-where":line.startsWith("+")?"patch-plus":line.startsWith("-")?"patch-minus":""
      pre.append(el("span",css,line||" "))
    }
    body.append(pre)
  }
  function publicTests(run) {
    const body=modal("Run record · "+run.label)
    const tests=run.tests
    if (tests) {
      body.append(title("Public tests"),text(fmt(tests.passed)+" passed, "+fmt(tests.failed)+" failed, "+fmt(tests.total)+" total. Recorded status "+tests.status+"."))
      if (tests.command) body.append(box("Test command",tests.command))
    }
    if (run.model) body.append(title("Model"),text(run.model))
    if (run.settings) body.append(title("Settings"),el("pre","",serial(run.settings)))
    if (run.note) body.append(title("Note"),text(run.note))
    body.append(title("Baseline SHA-256"),el("pre","",original.sha256),title("Run SHA-256"),el("pre","",run.sha256))
  }
  function buildRow(run,index) {
    const row=button("","run",event=>{
      const cell=event.target.closest("[data-group]")
      chooseRun(run,true,cell?Number(cell.dataset.group):null)
    })
    const label=el("span","row-label")
    label.append(el("code","",run.role==="control"?"C"+(index+1):String(index+1).padStart(2,"0")),el("span","",run.label))
    if(run.role==="agent" && /^Run 0?[1-9]$/.test(run.label)) label.firstElementChild.remove()
    if(run.role==="control") {
      const control=run.sha256===original.sha256?"Negative":"Positive"
      label.lastElementChild.append(el("small","control-kind",control+" control"))
    }
    const tests=el("span","tests")
    tests.append(el("span","sr","Public tests "))
    if (run.tests) {
      const t=run.tests
      tests.classList.add(t.status==="pass"?"good":"bad")
      tests.append(el("b","",t.status==="pass"?"✓":t.status==="fail"?"×":"?"),fmt(t.passed)+" / "+fmt(t.total))
      tests.title=t.status+" · "+t.failed+" failed"
    } else tests.append("—")
    const track=el("span","track")
    track.setAttribute("aria-hidden","true")
    const checked=total(run.groups,"checked")
    const planned=total(run.groups,"total")
    const different=total(run.groups,"different")
    for (const [i,group] of run.groups.entries()) {
      const block=el("i",status(group)+(group.different&&group.inconclusive?" partial":""))
      block.dataset.group=String(i)
      block.title=group.title+" · "+fmt(group.different)+" differences · "+fmt(group.inconclusive)+" unresolved"
      track.append(block)
    }
    if (!track.childElementCount) track.append("No groups")
    const checks=el("span","number checked")
    checks.append(el("span","sr","Checked "),fmt(checked))
    if (checked!==planned) checks.append(" / "+fmt(planned))
    const differences=el("span","number"+(different?" changed":""))
    differences.append(el("span","sr","Differences "),checked?fmt(different):"—")
    const arrow=el("span","chev","↘")
    arrow.setAttribute("aria-hidden","true")
    row.append(label,tests,track,checks,differences,badge(run.status),arrow)
    runRows.set(run,row)
    $("runs").append(row)
  }
  // The report uses the observations already saved by the comparator. The
  // viewer never runs a refactor or evaluates its patch.
  const imageStudy=report.study?.kind==="image-refactor"
  function studyTools() {
    if (!imageStudy) return
    const row=el("div","walk")
    for (const [id,group,caption] of [
      ["resize-floor","resize","See the lost row"],
      ["dither-transpose","async","Inspect changed pixels"],
    ]) {
      const run=controls.find(r=>r.id===id)
      const index=run?.groups.findIndex(g=>g.id===group && g.first)
      if (index>=0) row.append(button(caption+" ↘","",()=>chooseRun(run,true,index)))
    }
    if (row.childElementCount) {
      row.prepend(el("strong","","Deliberate edits"))
      $("subtitle").after(row)
    }
  }
  function readLink() {
    const matched=location.hash.match(/^#([\w.-]+)\/([\w.-]+)$/)
    const selected=matched && runs.find(r=>r.id===matched[1])
    if (!selected) return false
    const index=selected.groups.findIndex(g=>g.id===matched[2])
    if (index<0) return false
    chooseRun(selected,true,index)
    return true
  }
  function remember(run,group) {
    if (![run.id,group.id].every(id=>typeof id==="string" && /^[\w.-]+$/.test(id))) return
    try {history.replaceState(null,"","#"+run.id+"/"+group.id)} catch {}
  }
  function readFrame(observed) {
    const value=(observed?.pixels||observed)?.value
    const bytes=value?.data?.values
    const {width:w,height:h}=value||{}
    if (![w,h].every(n=>Number.isInteger(n)&&n>0&&n<=32) ||
      !Array.isArray(bytes)||bytes.length!==w*h*4||
      !bytes.every(v=>Number.isInteger(v)&&v>=0&&v<=255)) return null
    return {w,h,pixel(x,y){
      if (x>=w||y>=h) return null
      const i=(y*w+x)*4
      return bytes.slice(i,i+4)
    }}
  }
  function frames(g,body) {
    if (!imageStudy) return
    const first=g.first
    const a=readFrame(first.before),b=readFrame(first.after)
    if (!a || !b) return
    const w=Math.max(a.w,b.w), h=Math.max(a.h,b.h)
    const diffs=[]
    for(let y=0;y<h;y++) for(let x=0;x<w;x++) {
      if (String(a.pixel(x,y))!==String(b.pixel(x,y))) diffs.push(y*w+x)
    }
    if (!diffs.length) return
    const panel=el("div","pixel-lab")
    const intro=el("div","pixel-intro")
    intro.append(el("strong","",diffs.length===1?"1 pixel differs":fmt(diffs.length)+" pixels differ"))
    const check=el("input")
    check.type="checkbox"
    const transparency=el("label","")
    transparency.append(check," Show transparency")
    intro.append(transparency)
    const pair=el("div","pixel-grid")
    const selection=el("div","pixel-select")
    const counter=el("span")
    const range=el("input")
    range.setAttribute("aria-label","Pixel position in row order")
    range.type="range"
    range.min="0"
    range.max=String(w*h-1)
    range.value=String(diffs[0])
    const next=button("Next change →","",()=>{
      range.value=String(diffs.find(i=>i>Number(range.value))??diffs[0])
      draw()
    })
    selection.append(counter,range,next)
    const panes=[a,b].map((frame,i)=>{
      const pane=el("div","pixel-pane")
      const side=i===0?"Original":"Edited"
      pane.append(el("strong","",side+" · "+frame.w+" × "+frame.h))
      const view=el("canvas")
      view.width=32*w
      view.height=32*h
      if(w>=h) view.className="wide"
      view.setAttribute("aria-label",side+" output, magnified")
      view.setAttribute("role","img")
      const sample=el("code")
      pane.append(view,sample)
      pair.append(pane)
      view.addEventListener("click",event=>{
        const box=view.getBoundingClientRect()
        const cx=Math.floor((event.clientX-box.left)*w/box.width)
        const cy=Math.floor((event.clientY-box.top)*h/box.height)
        if(cx>=0&&cx<w&&cy>=0&&cy<h) {range.value=String(cy*w+cx);draw()}
      })
      return {frame,view,sample}
    })
    const detail=el("p","pixel-note")
    detail.setAttribute("aria-live","polite")
    function draw() {
      const i=Number(range.value)
      const x=i%w, y=Math.floor(i/w)
      counter.textContent="("+x+", "+y+")"
      range.setAttribute("aria-valuetext","Column "+x+", row "+y)
      for (const {frame,view,sample} of panes) {
        const c=view.getContext("2d")
        c.clearRect(0,0,view.width,view.height)
        for(let py=0;py<h;py++) for(let px=0;px<w;px++) {
          const bytes=frame.pixel(px,py)
          const left=px*32,top=py*32
          if (!bytes) {
            c.strokeStyle="#756b63"
            c.lineWidth=1.25
            c.beginPath()
            c.moveTo(left+9,top+9);c.lineTo(left+23,top+23)
            c.moveTo(left+23,top+9);c.lineTo(left+9,top+23)
            c.stroke()
            continue
          }
          const [r,g,b,alpha]=bytes
          c.fillStyle="rgba("+[r,g,b,check.checked?alpha/255:1].join(",")+")"
          c.fillRect(left,top,32,32)
          c.strokeStyle="rgba(255,255,255,0.42)"
          c.lineWidth=1
          c.strokeRect(left+.5,top+.5,31,31)
        }
        c.strokeStyle="#191b1f"
        c.lineWidth=4
        c.strokeRect(32*x+3,32*y+3,26,26)
        c.strokeStyle="white"
        c.lineWidth=2
        c.strokeRect(32*x+3,32*y+3,26,26)
        const bytes=frame.pixel(x,y)
        sample.textContent=bytes?"RGBA "+bytes.join(", "):"No pixel"
      }
      const left=a.pixel(x,y),right=b.pixel(x,y)
      const note=!left||!right?"The dimensions changed. A cross marks a missing pixel.":
        String(left)===String(right)?"The four bytes match at this position.":
        left[3]===0&&right[3]===0?"The RGB bytes changed under zero alpha. Both pixels look transparent.":
        "The outlined pixel has different bytes in the two frames."
      detail.textContent=note+(check.checked?"":" The grid shows RGB at full opacity.")
    }
    check.onchange=range.oninput=draw
    draw()
    panel.append(intro,pair,selection,detail)
    body.append(panel)
  }
  function overview() {
    const n=main.length
    const tests=main.filter(run=>run.tests)
    const resolved=main.filter(run=>run.status==="same").length
    const delta=main.filter(run=>run.status==="different").length
    const heading = ["Rattle Time Machine","Ouroboros","Ouroboros · Rattle Time Machine"].includes(report.title)
      ? agents?"Behavior across refactors":n?"Behavior comparison":"Control check"
      : report.title
    const complete=main.length===5 && main.every(r=>r.status==="same" && r.tests?.status==="pass" && r.groups.every(g=>g.checked===g.total && !g.different && !g.inconclusive))
    $("title").textContent=imageStudy && complete?"Five refactors. No differences found.":heading
    document.title=$("title").textContent+" · Ouroboros · Rattle Time Machine"
    $("eyebrow").textContent=agents?"Refactor study":n?"Comparison report":"Control report"
    $("subtitle").textContent=report.subtitle
    studyTools()
    const counts=$("counts")
    if (n) {
      count(counts,agents?"AI refactors":n===1?"Candidate":"Candidates",fmt(n))
      if (tests.length) count(counts,"Public suite",fmt(tests.filter(run=>run.tests.status==="pass").length),fmt(tests.length))
      else count(counts,"Matched runs",fmt(resolved))
      count(counts,"With changes",fmt(delta),fmt(n))
    }
    const header=el("div","thead")
    for (const name of ["Run","Public tests","Check groups","Checked","Differences","Result",""]) header.append(el("span","",name))
    $("runs").append(header)
    main.forEach(buildRow)
    if (controls.length) {
      $("runs").append(el("div","section-label","Control"+(controls.length>1?"s":"")+" · Excluded from totals"))
      controls.forEach(buildRow)
    }
    const unresolved=main.filter(run=>run.status==="inconclusive"||run.groups.some(g=>g.inconclusive)).length
    const warning=unresolved?fmt(unresolved)+(unresolved===1?" run has":" runs have")+" unresolved inputs. ":""
    $("scope").textContent=warning+"Select a run or segment to inspect a check group. Checked counts completed comparisons. Unresolved inputs are excluded from differences."
  }
  function chooseRun(run,scroll=false,requested=null) {
    currentRun=run
    for (const [key,node] of runRows) node.setAttribute("aria-pressed",String(key===run))
    const detail=$("detail")
    detail.replaceChildren()
    const top=el("div","spread"), name=el("div","title-group"), tools=el("div","tools")
    const h=el("h2","",run.label)
    h.id="current"
    name.append(h,badge(run.status))
    if (run.role==="control") name.append(el("span","tag",run.sha256===original.sha256?"Unchanged control":"Deliberate control"))
    tools.append(button("Run record","outline",()=>publicTests(run)))
    if (run.patch) tools.append(button("View patch","outline",()=>showPatch(run)))
    top.append(name,tools)
    const byline=el("div","byline")
    byline.append("Compared with "+original.label,el("code","",original.sha256.slice(0,10)),"→",el("code","",run.sha256.slice(0,10)))
    if (run.model) byline.append("· "+run.model)
    const back=button("↑ All runs","to-runs",()=>{
      try {history.replaceState(null,"",location.pathname+location.search)} catch {}
      const heading=$("runsTitle")
      heading.tabIndex=-1
      heading.focus({preventScroll:true})
      $("overview").scrollIntoView({block:"start"})
    })
    if (runs.length>1) tools.prepend(back)
    detail.append(top,byline)
    if (run.note) detail.append(el("p","note",run.note))
    if (run.groups.length) {
      const explorer=el("div","explorer")
      const rail=el("div","rail"), list=el("div","groups")
      const header=el("div","group-title")
      header.append(title("Check groups"),el("span","",fmt(run.groups.length)))
      const menu=el("select","group-select")
      menu.setAttribute("aria-label","Choose a group")
      const body=el("div","detail-body")
      body.id="group-body"
      for (const [index,g] of run.groups.entries()) {
        const b=button("","group",()=>selectGroup(index))
        const block=el("span","",g.title)
        const unresolved=g.inconclusive?" · "+fmt(g.inconclusive)+" unresolved":""
        const result=g.different?fmt(g.different)+" different":g.checked?fmt(g.checked)+" matched":"None checked"
        block.append(el("small","",result+unresolved))
        b.append(el("i",status(g)),block)
        list.append(b)
        menu.append(new Option(g.title+" · "+label[status(g)],String(index)))
      }
      menu.onchange=()=>selectGroup(Number(menu.value))
      rail.append(header,list,menu)
      explorer.append(rail,body)
      detail.append(explorer)
      let initial=run.groups.findIndex(g=>g.different>0)
      if (initial<0) initial=run.groups.findIndex(g=>g.inconclusive>0)
      selectGroup(requested??Math.max(0,initial),scroll)
    } else detail.append(el("p","note","No group results were recorded for this run."))
    if (scroll) {
      detail.focus({preventScroll:true})
      detail.scrollIntoView({block:"start"})
    }
    $("live").textContent="Selected "+run.label
  }
  function firstChange(a,b,path="$",depth=0) {
    if (Object.is(a,b)) return null
    if (depth>=32 || !a || !b || typeof a!=="object" || typeof b!=="object" || Array.isArray(a)!==Array.isArray(b))
      return {path,a,b}
    const keys=new Set([...Object.keys(a),...Object.keys(b)])
    for (const key of keys) {
      const child=path+(Array.isArray(a)?"["+key+"]":/^[a-zA-Z_$][\w$]*$/.test(key)?"."+key:"["+JSON.stringify(key)+"]")
      const ownA=Object.prototype.hasOwnProperty.call(a,key)
      const ownB=Object.prototype.hasOwnProperty.call(b,key)
      if (!ownA || !ownB) return {path:child,a:ownA?a[key]:undefined,b:ownB?b[key]:undefined}
      const found=firstChange(a[key],b[key],child,depth+1)
      if (found) return found
    }
    return null
  }
  function pair(a,b) {
    const panes=el("div","panes")
    const description=value=>value===undefined?"(absent)":JSON.stringify(value,null,2)
    panes.append(box("Before · "+original.label,description(a),"before",false),
                 box("After · "+currentRun.label,description(b),"after",false))
    return panes
  }
  function witness(g,body) {
    const first=g.first
    const position=first.index
    const ordered=g.kind==="exhaustive"&&!g.inconclusive && g.checked===g.total && !report.subtitle?.startsWith("Replay of ")
    body.append(title(ordered?"First difference in the domain":"First observed difference"),
      el("p","caption","Case index "+fmt(position)+" in the declared order, counting from zero. Smaller inputs may exist outside the cases checked."))
    if (imageStudy && currentRun.role==="control" && currentRun.id==="resize-floor" && g.id==="resize" && first.index===83) {
      body.append(el("p","lesson","A 2 × 1 crop at width 3 needs a height of 1.5. The original rounds up to two rows. The edit drops the second row."))
    } else if (imageStudy && currentRun.role==="control" && currentRun.id==="dither-transpose" && g.id==="trace" && first.index===507) {
      body.append(el("p","lesson","At zero strength the trace selects a new target color, while the output stays the same. Open Async transforms to see a changed frame."))
    }
    frames(g,body)
    const isExcerpt=first.before?.$type==="excerpt"&&first.after?.$type==="excerpt"
    let change
    if (isExcerpt) {
      const path=first.before.path.map(key=>typeof key==="number"?"["+key+"]":"."+key).join("")
      const field=v=>v.value!==undefined?v.value:v.text??v.preview
      change={path:"$"+path,a:field(first.before),b:field(first.after)}
      body.append(el("p","caption","These large observations are excerpted. Compare the retained values or replay the input for the complete result."))
    } else {
      change=firstChange(first.before,first.after)
    }
    const onlyField=change && (isExcerpt||change.path!=="$")
    if (imageStudy && g.id==="resize" && first.before?.plan?.value?.height!==first.after?.plan?.value?.height) {
      change={path:"$.plan.value.height",a:first.before.plan.value.height,b:first.after.plan.value.height}
    }
    if (onlyField) {
      const location=el("p","caption","Changed field ")
      location.append(el("code","",change.path))
      body.append(location,pair(change.a,change.b))
    } else body.append(pair(first.before,first.after))
    body.append(box("Input · "+g.id+":"+first.index,JSON.stringify(first.input,null,2)))
    if (onlyField) {
      const raw=el("details")
      raw.append(el("summary","",isExcerpt?"Excerpts and hashes":"Full observations"),pair(first.before,first.after))
      body.append(raw)
    }
    body.append(box("Replay command",first.replay,"command"))
    body.append(el("p","caption","Review the command first. Replay executes the selected implementations on your machine."))
  }
  function selectGroup(index,saveLink=true) {
    const group=currentRun.groups[index]
    if(saveLink) remember(currentRun,group)
    const body=$("group-body")
    const list=document.querySelector(".groups")
    const chosen=list.children[index]
    for (const b of list.children) b.setAttribute("aria-pressed",String(b===chosen))
    document.querySelector(".group-select").value=String(index)
    if (chosen.offsetTop-list.offsetTop<list.scrollTop || chosen.offsetTop-list.offsetTop+chosen.offsetHeight>list.scrollTop+list.clientHeight)
      list.scrollTop=Math.max(0,chosen.offsetTop-list.offsetTop-20)
    body.replaceChildren()
    const head=el("div","title-group")
    head.append(title(group.title),el("span","tag",group.kind==="exhaustive"?"Exhaustive":"Sampled"))
    body.append(head,el("p","caption",group.domain))
    const order=el("p","caption")
    order.append(el("strong","","Order · "),group.order)
    body.append(order)
    const stats=el("dl","stats")
    for (const [name,key] of [["Planned","total"],["Checked","checked"],["Different","different"],["Unresolved","inconclusive"]])
      count(stats,name,key==="different"&&group.checked===0?"—":fmt(group[key]))
    body.append(stats)
    const state=status(group)
    const statement=el("div","statement "+state)
    const lines=el("div")
    const meaning = state==="different"?"Observed outputs differ":
      state==="same"?"All checked observations match":"Comparison incomplete"
    lines.append(el("strong","",meaning))
    if (group.inconclusive) lines.append(text(fmt(group.inconclusive)+" planned inputs have no conclusive result."))
    if (state==="same") lines.append(text("This result covers the stated "+(group.kind==="sampled"?"sample":"finite domain")+" only."))
    if (state==="different") lines.append(text("Review both observations to decide whether the change was intended."))
    statement.append(el("i",state),lines)
    body.append(statement)
    if (group.note) body.append(el("p","note",group.note))
    if (group.first) witness(group,body)
    else if (group.different>0) body.append(text("The recorded result contains no replayable witness."))
    const other=currentRun.groups.findIndex(g=>g.different>0 && g!==group)
    if (other!==-1) {
      let next=currentRun.groups.findIndex((g,i)=>i>index && g.different>0)
      if (next===-1) next=other
      body.append(button("Next differing group →","outline",()=>selectGroup(next)))
    }
    $("live").textContent=group.title+" · "+label[state]
  }
  $("save").onclick=()=>save(JSON.stringify(report,null,2)+"\n","time-machine.json","application/json")
  $("method").onclick=method
  $("source").onclick=hashes
  $("close").onclick=()=>$("dialog").close()
  overview()
  if (!readLink()) chooseRun(main.find(r=>r.status==="different")||main[0]||controls[0])
  window.addEventListener("hashchange",readLink)
})()
